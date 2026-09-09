import request from "supertest";
import { describe, expect, it } from "vitest";
import type {
  BillingOverviewResponse,
  ClaimWebhookResult,
  PlanTier,
  SubscriptionEntity,
} from "@pagepilot/contracts";
import { createApp } from "../src/http/app.js";
import type { BillingStore } from "../src/billing/billing-store.js";
import type { BillingProvider } from "../src/billing/stripe-provider.js";

/**
 * In-memory billing store implementing the crash-safe ledger state machine
 */
class InMemoryCrashSafeBillingStore implements BillingStore {
  subscriptions: Map<string, SubscriptionEntity> = new Map();
  ledger: Map<
    string,
    {
      eventId: string;
      status: "processing" | "processed" | "failed" | "ignored";
      leaseExpiresAt: number;
      retryCount: number;
      maxRetries: number;
      errorMessage: string | null;
      processedAt: string | null;
    }
  > = new Map();

  // Test mutation hook to simulate transient failure
  failNextMutation: boolean = false;

  async getSubscription(orgId: string): Promise<SubscriptionEntity | null> {
    return this.subscriptions.get(orgId) ?? null;
  }

  async getUsageOverview(orgId: string): Promise<BillingOverviewResponse> {
    const sub = this.subscriptions.get(orgId)!;
    return {
      subscription: sub,
      limits: {} as any,
      usage: {
        activePagesCount: 1,
        monthlyAuditRunsCount: 0,
        periodStart: new Date().toISOString(),
        periodEnd: new Date().toISOString(),
      },
      isPastDue: false,
      isGracePeriodActive: false,
      daysRemainingInGracePeriod: null,
    };
  }

  async claimWebhookEvent(event: any, leaseSeconds: number = 60): Promise<ClaimWebhookResult> {
    const existing = this.ledger.get(event.id);
    const now = Date.now();

    if (!existing) {
      this.ledger.set(event.id, {
        eventId: event.id,
        status: "processing",
        leaseExpiresAt: now + leaseSeconds * 1000,
        retryCount: 0,
        maxRetries: 5,
        errorMessage: null,
        processedAt: null,
      });
      return { action: "process" };
    }

    if (existing.status === "processed" || existing.status === "ignored") {
      return { action: "skip_terminal", status: existing.status };
    }

    if (existing.status === "processing" && existing.leaseExpiresAt > now) {
      return { action: "in_flight" };
    }

    if (existing.status === "processing" && existing.leaseExpiresAt <= now) {
      existing.retryCount += 1;
      existing.leaseExpiresAt = now + leaseSeconds * 1000;
      return { action: "reclaimed", retryCount: existing.retryCount };
    }

    if (existing.status === "failed") {
      if (existing.retryCount < existing.maxRetries) {
        existing.status = "processing";
        existing.retryCount += 1;
        existing.leaseExpiresAt = now + leaseSeconds * 1000;
        existing.errorMessage = null;
        return { action: "retry", retryCount: existing.retryCount };
      }
      return { action: "max_retries_exceeded" };
    }

    return { action: "in_flight" };
  }

  async finalizeWebhookEvent(
    eventId: string,
    status: "processed" | "failed" | "ignored",
    errorMessage?: string,
  ): Promise<void> {
    const entry = this.ledger.get(eventId);
    if (entry) {
      entry.status = status;
      entry.errorMessage = errorMessage ?? null;
      if (status === "processed" || status === "ignored") {
        entry.processedAt = new Date().toISOString();
      }
    }
  }

  async applySubscriptionUpdate(
    event: any,
  ): Promise<{ status: "applied" | "ignored"; reason?: string; planId?: PlanTier }> {
    if (this.failNextMutation) {
      this.failNextMutation = false;
      throw new Error("Simulated database failure during subscription update");
    }

    const orgId = event.data?.object?.metadata?.organizationId || event.data?.object?.client_reference_id;
    const eventCreatedAt = event.created ? new Date(event.created * 1000).toISOString() : new Date().toISOString();

    const existing = this.subscriptions.get(orgId);
    if (existing && existing.stripeEventCreatedAt) {
      // Monotonic guard: reject older out-of-order events
      if (new Date(existing.stripeEventCreatedAt).getTime() > new Date(eventCreatedAt).getTime()) {
        return { status: "ignored", reason: "out_of_order" };
      }
    }

    const updated: SubscriptionEntity = {
      id: existing?.id || crypto.randomUUID(),
      organizationId: orgId,
      stripeCustomerId: event.data?.object?.customer || "cus_test",
      stripeSubscriptionId: event.data?.object?.id || "sub_test",
      planId: (event.data?.object?.metadata?.planId as PlanTier) || "pro",
      status: "active",
      currentPeriodStart: new Date().toISOString(),
      currentPeriodEnd: new Date(Date.now() + 30 * 86400000).toISOString(),
      cancelAtPeriodEnd: false,
      gracePeriodUntil: null,
      stripeEventCreatedAt: eventCreatedAt,
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.subscriptions.set(orgId, updated);
    return { status: "applied", planId: updated.planId };
  }

  async handlePaymentFailure(event: any): Promise<void> {
    const customerId = event.data?.object?.customer;
    for (const sub of this.subscriptions.values()) {
      if (sub.stripeCustomerId === customerId) {
        sub.status = "past_due";
        sub.gracePeriodUntil = new Date(Date.now() + 7 * 86400000).toISOString();
      }
    }
  }
}

/**
 * Deterministic billing provider with mock signature verification
 */
class TestBillingProvider implements BillingProvider {
  async createCheckoutSession(): Promise<{ checkoutUrl: string; sessionId: string }> {
    return { checkoutUrl: "https://checkout.stripe.com/test", sessionId: "cs_123" };
  }

  async createCustomerPortalSession(): Promise<{ portalUrl: string }> {
    return { portalUrl: "https://billing.stripe.com/portal" };
  }

  async cancelSubscription(_subscriptionId: string): Promise<void> {}

  verifyWebhookSignature(payload: string | Buffer, signature: string, _secret: string): any {
    if (signature === "invalid-signature") {
      throw new Error("No signatures found matching the expected signature for payload");
    }
    const raw = typeof payload === "string" ? payload : payload.toString("utf-8");
    return JSON.parse(raw);
  }
}

describe("Stripe Webhook Crash-Safe Ledger & Lifecycle", () => {
  const testOrgId = "11111111-1111-4111-8111-111111111111";

  function createTestServer(store: InMemoryCrashSafeBillingStore) {
    const provider = new TestBillingProvider();
    return createApp({
      getBillingStore: () => store,
      billingProvider: provider,
      stripeWebhookSecret: "whsec_test",
    });
  }

  it("rejects webhook requests with missing or invalid Stripe signature", async () => {
    const store = new InMemoryCrashSafeBillingStore();
    const app = createTestServer(store);

    // Missing signature
    const missingRes = await request(app)
      .post("/api/webhooks/stripe")
      .send({ id: "evt_1", type: "customer.subscription.updated" });
    expect(missingRes.status).toBe(400);
    expect(missingRes.body.error).toContain("Missing stripe-signature");

    // Invalid signature
    const invalidRes = await request(app)
      .post("/api/webhooks/stripe")
      .set("stripe-signature", "invalid-signature")
      .send({ id: "evt_1", type: "customer.subscription.updated" });
    expect(invalidRes.status).toBe(400);
    expect(invalidRes.body.error).toContain("signature verification failed");
  });

  it("atomically claims a new event and finalizes as processed", async () => {
    const store = new InMemoryCrashSafeBillingStore();
    const app = createTestServer(store);

    const event = {
      id: "evt_test_100",
      type: "customer.subscription.updated",
      created: Math.floor(Date.now() / 1000),
      data: {
        object: {
          id: "sub_100",
          customer: "cus_100",
          metadata: { organizationId: testOrgId, planId: "pro" },
        },
      },
    };

    const res = await request(app)
      .post("/api/webhooks/stripe")
      .set("stripe-signature", "valid-signature")
      .send(event);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true, action: "processed" });

    // Ledger record verified
    const ledgerEntry = store.ledger.get("evt_test_100");
    expect(ledgerEntry).toBeDefined();
    expect(ledgerEntry?.status).toBe("processed");
    expect(ledgerEntry?.processedAt).not.toBeNull();

    // Subscription applied
    const sub = await store.getSubscription(testOrgId);
    expect(sub?.planId).toBe("pro");
  });

  it("suppresses duplicate event deliveries without reprocessing", async () => {
    const store = new InMemoryCrashSafeBillingStore();
    const app = createTestServer(store);

    const event = {
      id: "evt_test_duplicate",
      type: "customer.subscription.updated",
      created: Math.floor(Date.now() / 1000),
      data: {
        object: {
          id: "sub_dup",
          customer: "cus_dup",
          metadata: { organizationId: testOrgId, planId: "team" },
        },
      },
    };

    // First delivery: processes
    const firstRes = await request(app)
      .post("/api/webhooks/stripe")
      .set("stripe-signature", "valid-sig")
      .send(event);
    expect(firstRes.status).toBe(200);
    expect(firstRes.body.action).toBe("processed");

    // Second delivery (duplicate replay)
    const secondRes = await request(app)
      .post("/api/webhooks/stripe")
      .set("stripe-signature", "valid-sig")
      .send(event);

    // Duplicate returns 200 with skipped_duplicate
    expect(secondRes.status).toBe(200);
    expect(secondRes.body).toEqual({ received: true, action: "skipped_duplicate" });
  });

  it("returns HTTP 503 when concurrent delivery arrives while an active lease is in flight", async () => {
    const store = new InMemoryCrashSafeBillingStore();
    const app = createTestServer(store);

    // Pre-populate event in "processing" state with an unexpired future lease
    store.ledger.set("evt_in_flight", {
      eventId: "evt_in_flight",
      status: "processing",
      leaseExpiresAt: Date.now() + 50000, // active 50s lease
      retryCount: 0,
      maxRetries: 5,
      errorMessage: null,
      processedAt: null,
    });

    const event = {
      id: "evt_in_flight",
      type: "customer.subscription.updated",
      created: Math.floor(Date.now() / 1000),
      data: { object: { metadata: { organizationId: testOrgId } } },
    };

    const res = await request(app)
      .post("/api/webhooks/stripe")
      .set("stripe-signature", "valid-sig")
      .send(event);

    // Worker B receives 503 so Stripe will retry later
    expect(res.status).toBe(503);
    expect(res.body.error).toContain("currently being processed");
  });

  it("reclaims crashed worker event when lease has expired and completes processing", async () => {
    const store = new InMemoryCrashSafeBillingStore();
    const app = createTestServer(store);

    // Worker A crashed: status is "processing" but lease expired 10 seconds ago
    store.ledger.set("evt_crashed", {
      eventId: "evt_crashed",
      status: "processing",
      leaseExpiresAt: Date.now() - 10000, // expired!
      retryCount: 0,
      maxRetries: 5,
      errorMessage: null,
      processedAt: null,
    });

    const event = {
      id: "evt_crashed",
      type: "customer.subscription.updated",
      created: Math.floor(Date.now() / 1000),
      data: {
        object: {
          id: "sub_recovered",
          customer: "cus_recovered",
          metadata: { organizationId: testOrgId, planId: "team" },
        },
      },
    };

    // Subsequent delivery: successfully reclaims the lease and processes
    const res = await request(app)
      .post("/api/webhooks/stripe")
      .set("stripe-signature", "valid-sig")
      .send(event);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true, action: "processed" });

    const entry = store.ledger.get("evt_crashed");
    expect(entry?.status).toBe("processed");
    // Retry count incremented to 1
    expect(entry?.retryCount).toBe(1);

    const sub = await store.getSubscription(testOrgId);
    expect(sub?.planId).toBe("team");
  });

  it("suppresses older out-of-order events using monotonic timestamp guard", async () => {
    const store = new InMemoryCrashSafeBillingStore();
    const app = createTestServer(store);

    const nowSeconds = Math.floor(Date.now() / 1000);

    // Step 1: Process newer event (T = 1000)
    const newerEvent = {
      id: "evt_newer_1000",
      type: "customer.subscription.updated",
      created: nowSeconds,
      data: {
        object: {
          id: "sub_newer",
          customer: "cus_1",
          metadata: { organizationId: testOrgId, planId: "team" },
        },
      },
    };

    await request(app)
      .post("/api/webhooks/stripe")
      .set("stripe-signature", "valid-sig")
      .send(newerEvent);

    const currentSub = await store.getSubscription(testOrgId);
    expect(currentSub?.planId).toBe("team");

    // Step 2: Delayed older event arrives (T = 500)
    const olderEvent = {
      id: "evt_older_500",
      type: "customer.subscription.updated",
      created: nowSeconds - 500, // 500 seconds in the past!
      data: {
        object: {
          id: "sub_older",
          customer: "cus_1",
          metadata: { organizationId: testOrgId, planId: "pro" }, // Older plan
        },
      },
    };

    const olderRes = await request(app)
      .post("/api/webhooks/stripe")
      .set("stripe-signature", "valid-sig")
      .send(olderEvent);

    // Event is finalized as "ignored" due to out_of_order
    expect(olderRes.status).toBe(200);
    expect(olderRes.body).toEqual({ received: true, action: "ignored" });

    // Monotonic guard protected the newer state: plan is STILL team!
    const preservedSub = await store.getSubscription(testOrgId);
    expect(preservedSub?.planId).toBe("team");
  });

  it("returns HTTP 500 on unapplied mutation and records failure in ledger so Stripe can retry", async () => {
    const store = new InMemoryCrashSafeBillingStore();
    const app = createTestServer(store);

    // Simulate transient database failure during mutation
    store.failNextMutation = true;

    const event = {
      id: "evt_transient_error",
      type: "customer.subscription.updated",
      created: Math.floor(Date.now() / 1000),
      data: {
        object: {
          id: "sub_fail",
          customer: "cus_fail",
          metadata: { organizationId: testOrgId, planId: "team" },
        },
      },
    };

    const res = await request(app)
      .post("/api/webhooks/stripe")
      .set("stripe-signature", "valid-sig")
      .send(event);

    // Fails closed with 500
    expect(res.status).toBe(500);
    expect(res.body.error).toContain("Simulated database failure");

    // Event is recorded as "failed" in ledger with error message
    const entry = store.ledger.get("evt_transient_error");
    expect(entry?.status).toBe("failed");
    expect(entry?.errorMessage).toContain("Simulated database failure");

    // Subscription was NOT mutated
    const sub = await store.getSubscription(testOrgId);
    expect(sub).toBeNull();
  });
});
