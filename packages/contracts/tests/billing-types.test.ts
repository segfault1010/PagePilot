import { describe, expect, it } from "vitest";
import {
  billingOverviewResponseSchema,
  checkoutSessionRequestSchema,
  checkoutSessionResponseSchema,
  claimWebhookResultSchema,
  ConfigurationError,
  customerPortalSessionRequestSchema,
  customerPortalSessionResponseSchema,
  PLAN_LIMITS,
  PLAN_TIERS,
  resolveBillingMode,
  subscriptionSchema,
  subscriptionStatusSchema,
  usageRecordSchema,
} from "../src/index.js";

describe("Billing Contracts and Schemas", () => {
  const validUuid = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";
  const validTimestamp = "2026-09-11T12:00:00.000Z";

  describe("Plan Tiers and Limits", () => {
    it("defines the 4 required plan tiers", () => {
      expect(PLAN_TIERS).toEqual(["free", "pro", "team", "enterprise"]);
    });

    it("has strict limits for all tiers with free default", () => {
      expect(PLAN_LIMITS.free).toEqual({
        name: "Free",
        maxMonitoredPages: 1,
        monthlyAuditRunsQuota: 10,
        retentionDays: 90,
        maxMembers: 1,
        supportLevel: "Community",
      });

      expect(PLAN_LIMITS.pro).toEqual({
        name: "Pro",
        maxMonitoredPages: 5,
        monthlyAuditRunsQuota: 100,
        retentionDays: 90,
        maxMembers: 5,
        supportLevel: "Standard",
      });

      expect(PLAN_LIMITS.team).toEqual({
        name: "Team",
        maxMonitoredPages: 25,
        monthlyAuditRunsQuota: 500,
        retentionDays: 365,
        maxMembers: 9999,
        supportLevel: "Priority",
      });

      expect(PLAN_LIMITS.enterprise.maxMonitoredPages).toBe(999999);
      expect(PLAN_LIMITS.enterprise.monthlyAuditRunsQuota).toBe(999999);
    });
  });

  describe("Subscription Schema", () => {
    it("validates a valid subscription record", () => {
      const validSub = {
        id: validUuid,
        organizationId: validUuid,
        stripeCustomerId: "cus_test_123",
        stripeSubscriptionId: "sub_test_123",
        planId: "pro",
        status: "active",
        currentPeriodStart: validTimestamp,
        currentPeriodEnd: "2026-10-11T12:00:00.000Z",
        cancelAtPeriodEnd: false,
        gracePeriodUntil: null,
        stripeEventCreatedAt: validTimestamp,
        createdAt: validTimestamp,
        updatedAt: validTimestamp,
      };

      const parsed = subscriptionSchema.parse(validSub);
      expect(parsed.planId).toBe("pro");
      expect(parsed.status).toBe("active");
    });

    it("rejects invalid plan tiers and statuses", () => {
      expect(() =>
        subscriptionStatusSchema.parse("nonexistent_status"),
      ).toThrow();

      expect(() =>
        subscriptionSchema.parse({
          id: validUuid,
          organizationId: validUuid,
          stripeCustomerId: "cus_test_123",
          planId: "mega-vip",
          status: "active",
          currentPeriodStart: validTimestamp,
          currentPeriodEnd: validTimestamp,
          cancelAtPeriodEnd: false,
          createdAt: validTimestamp,
          updatedAt: validTimestamp,
        }),
      ).toThrow();
    });
  });

  describe("Usage Record Schema", () => {
    it("validates valid monthly usage record", () => {
      const usage = {
        id: validUuid,
        organizationId: validUuid,
        metric: "audit_runs",
        periodStart: validTimestamp,
        periodEnd: "2026-10-11T12:00:00.000Z",
        quantity: 15,
        createdAt: validTimestamp,
        updatedAt: validTimestamp,
      };

      const parsed = usageRecordSchema.parse(usage);
      expect(parsed.quantity).toBe(15);
    });

    it("rejects negative audit count", () => {
      expect(() =>
        usageRecordSchema.parse({
          id: validUuid,
          organizationId: validUuid,
          metric: "audit_runs",
          periodStart: validTimestamp,
          periodEnd: "2026-10-11T12:00:00.000Z",
          quantity: -1,
          createdAt: validTimestamp,
          updatedAt: validTimestamp,
        }),
      ).toThrow();
    });
  });

  describe("Stripe Claim Webhook Result Schema", () => {
    it("validates claim result records", () => {
      const result = {
        action: "process",
        status: "processing",
        retryCount: 0,
      };

      const parsed = claimWebhookResultSchema.parse(result);
      expect(parsed.action).toBe("process");
    });
  });

  describe("Checkout & Portal Schemas", () => {
    it("validates checkout session input and output", () => {
      const input = {
        planId: "pro",
        successUrl: "https://app.pagepilot.com/billing?session_id={CHECKOUT_SESSION_ID}",
        cancelUrl: "https://app.pagepilot.com/billing",
      };

      const parsed = checkoutSessionRequestSchema.parse(input);
      expect(parsed.planId).toBe("pro");

      const response = checkoutSessionResponseSchema.parse({
        checkoutUrl: "https://checkout.stripe.com/pay/cs_test_123",
        sessionId: "cs_test_123",
      });
      expect(response.sessionId).toBe("cs_test_123");
    });

    it("rejects invalid redirect URLs", () => {
      expect(() =>
        checkoutSessionRequestSchema.parse({
          planId: "pro",
          successUrl: "not-a-valid-url",
        }),
      ).toThrow();
    });

    it("validates portal session input and output", () => {
      const input = {
        returnUrl: "https://app.pagepilot.com/billing",
      };
      const parsed = customerPortalSessionRequestSchema.parse(input);
      expect(parsed.returnUrl).toBe("https://app.pagepilot.com/billing");

      const response = customerPortalSessionResponseSchema.parse({
        portalUrl: "https://billing.stripe.com/session/bps_test_123",
      });
      expect(response.portalUrl).toBe("https://billing.stripe.com/session/bps_test_123");
    });
  });

  describe("Billing Overview Schema", () => {
    it("validates complete billing overview response", () => {
      const overview = {
        subscription: {
          id: validUuid,
          organizationId: validUuid,
          stripeCustomerId: "cus_123",
          stripeSubscriptionId: "sub_123",
          planId: "pro",
          status: "active",
          currentPeriodStart: validTimestamp,
          currentPeriodEnd: "2026-10-11T12:00:00.000Z",
          cancelAtPeriodEnd: false,
          gracePeriodUntil: null,
          stripeEventCreatedAt: validTimestamp,
          createdAt: validTimestamp,
          updatedAt: validTimestamp,
        },
        limits: PLAN_LIMITS.pro,
        usage: {
          activePagesCount: 3,
          monthlyAuditRunsCount: 42,
          periodStart: validTimestamp,
          periodEnd: "2026-10-11T12:00:00.000Z",
        },
        isPastDue: false,
        isGracePeriodActive: false,
        daysRemainingInGracePeriod: null,
      };

      const parsed = billingOverviewResponseSchema.parse(overview);
      expect(parsed.subscription.planId).toBe("pro");
      expect(parsed.usage.activePagesCount).toBe(3);
    });
  });

  describe("Fail-Closed Billing Mode Configuration", () => {
    it("defaults to enforced when BILLING_MODE is unset", () => {
      const mode = resolveBillingMode({});
      expect(mode).toBe("enforced");
    });

    it("allows bypass in development or test environments", () => {
      const devMode = resolveBillingMode({
        BILLING_MODE: "bypass",
        NODE_ENV: "development",
      });
      expect(devMode).toBe("bypass");

      const testMode = resolveBillingMode({
        BILLING_MODE: "bypass",
        NODE_ENV: "test",
      });
      expect(testMode).toBe("bypass");
    });

    it("fails closed with ConfigurationError if bypass is attempted in production", () => {
      expect(() => {
        resolveBillingMode({
          BILLING_MODE: "bypass",
          NODE_ENV: "production",
        });
      }).toThrow(ConfigurationError);

      expect(() => {
        resolveBillingMode({
          BILLING_MODE: "bypass",
          NODE_ENV: "production",
        });
      }).toThrow(/BILLING_MODE="bypass" is strictly prohibited in production/);
    });
  });
});
