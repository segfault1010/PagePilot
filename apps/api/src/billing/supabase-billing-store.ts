import type { SupabaseClient } from "@supabase/supabase-js";
import type Stripe from "stripe";
import {
  PLAN_LIMITS,
  type BillingOverviewResponse,
  type ClaimWebhookResult,
  type PlanTier,
  type SubscriptionEntity,
  type WebhookEventStatus,
} from "@pagepilot/contracts";
import {
  createPrivilegedSupabaseClient,
  createServerSupabaseClient,
  getServerAuthConfig,
} from "../auth/supabase-server.js";
import type { BillingStore } from "./billing-store.js";

function toNormalizedIsoDate(val: any): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Date) return val.toISOString();
  const d = new Date(val);
  return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function mapSubscriptionRow(row: any): SubscriptionEntity {
  return {
    id: row.id,
    organizationId: row.organization_id,
    stripeCustomerId: row.stripe_customer_id,
    stripeSubscriptionId: row.stripe_subscription_id ?? null,
    planId: row.plan_id ?? "free",
    status: row.status ?? "active",
    currentPeriodStart: toNormalizedIsoDate(row.current_period_start),
    currentPeriodEnd: toNormalizedIsoDate(row.current_period_end),
    cancelAtPeriodEnd: Boolean(row.cancel_at_period_end),
    gracePeriodUntil: row.grace_period_until
      ? toNormalizedIsoDate(row.grace_period_until)
      : null,
    stripeEventCreatedAt: row.stripe_event_created_at
      ? toNormalizedIsoDate(row.stripe_event_created_at)
      : null,
    createdAt: toNormalizedIsoDate(row.created_at),
    updatedAt: toNormalizedIsoDate(row.updated_at),
  };
}

export function defaultFreeSubscription(orgId: string): SubscriptionEntity {
  // Match the UTC calendar month used by the quota reservation RPCs.
  const clock = new Date();
  const now = clock.toISOString();
  const year = clock.getUTCFullYear();
  const month = clock.getUTCMonth();
  const start = new Date(Date.UTC(year, month, 1)).toISOString();
  const nextMonth = new Date(Date.UTC(year, month + 1, 1)).toISOString();
  return {
    id: "00000000-0000-0000-0000-000000000000",
    organizationId: orgId,
    stripeCustomerId: "",
    stripeSubscriptionId: null,
    planId: "free",
    status: "active",
    currentPeriodStart: start,
    currentPeriodEnd: nextMonth,
    cancelAtPeriodEnd: false,
    gracePeriodUntil: null,
    stripeEventCreatedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

export class SupabaseBillingStore implements BillingStore {
  private client: SupabaseClient | null;
  private authToken?: string;
  private privilegedClient: SupabaseClient | null;

  constructor(
    client?: SupabaseClient | null,
    authToken?: string,
    privilegedClient?: SupabaseClient | null,
  ) {
    this.client = client ?? null;
    this.authToken = authToken;
    this.privilegedClient = privilegedClient ?? null;
  }

  private getClient(): SupabaseClient {
    const db =
      this.client ??
      createServerSupabaseClient(getServerAuthConfig(), this.authToken);
    if (!db) {
      throw new Error("Supabase client is not configured for billing store.");
    }
    return db;
  }

  private getPrivilegedClient(): SupabaseClient {
    const adminDb =
      this.privilegedClient ??
      createPrivilegedSupabaseClient(getServerAuthConfig()) ??
      this.client;
    if (!adminDb) {
      throw new Error(
        "Privileged Supabase client is not configured for billing operations.",
      );
    }
    return adminDb;
  }

  async getSubscription(orgId: string): Promise<SubscriptionEntity | null> {
    const db = this.getClient();
    const { data: row, error } = await db
      .from("subscriptions")
      .select()
      .eq("organization_id", orgId)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to get subscription: ${error.message}`);
    }

    if (!row) {
      return defaultFreeSubscription(orgId);
    }

    return mapSubscriptionRow(row);
  }

  async getUsageOverview(orgId: string): Promise<BillingOverviewResponse> {
    const db = this.getClient();
    const subscription = (await this.getSubscription(orgId)) || defaultFreeSubscription(orgId);
    const planLimits = PLAN_LIMITS[subscription.planId] || PLAN_LIMITS.free;

    // 1. Count active monitored pages
    const { count: activePagesCount, error: countError } = await db
      .from("monitored_pages")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .eq("status", "active");

    if (countError) {
      throw new Error(
        `Failed to count active monitored pages: ${countError.message}`,
      );
    }

    // 2. Query periodic usage
    const { data: usageRow, error: usageError } = await db
      .from("usage_records")
      .select("quantity")
      .eq("organization_id", orgId)
      .eq("metric", "audit_runs")
      .eq("period_start", subscription.currentPeriodStart)
      .maybeSingle();

    if (usageError) throw new Error("Failed to load monthly audit usage.");
    const monthlyAuditRunsCount = usageRow?.quantity ?? 0;
    const isPastDue = subscription.status === "past_due";
    let isGracePeriodActive = false;
    let daysRemainingInGracePeriod: number | null = null;

    if (isPastDue && subscription.gracePeriodUntil) {
      const graceEnd = new Date(subscription.gracePeriodUntil).getTime();
      const now = Date.now();
      if (graceEnd > now) {
        isGracePeriodActive = true;
        daysRemainingInGracePeriod = Math.ceil(
          (graceEnd - now) / (1000 * 60 * 60 * 24),
        );
      }
    }

    return {
      subscription,
      limits: planLimits,
      usage: {
        activePagesCount: activePagesCount ?? 0,
        monthlyAuditRunsCount,
        periodStart: subscription.currentPeriodStart,
        periodEnd: subscription.currentPeriodEnd,
      },
      isPastDue,
      isGracePeriodActive,
      daysRemainingInGracePeriod,
    };
  }

  async claimWebhookEvent(
    event: Stripe.Event,
    leaseSeconds: number = 60,
  ): Promise<ClaimWebhookResult> {
    const adminDb = this.getPrivilegedClient();
    const eventCreatedAt = new Date(event.created * 1000).toISOString();

    const { data, error } = await adminDb.rpc("claim_stripe_webhook_event", {
      p_event_id: event.id,
      p_event_type: event.type,
      p_event_created_at: eventCreatedAt,
      p_payload: event as any,
      p_lease_seconds: leaseSeconds,
    });

    if (error) {
      throw new Error(`Failed to claim stripe webhook event: ${error.message}`);
    }

    return data as ClaimWebhookResult;
  }

  async finalizeWebhookEvent(
    eventId: string,
    status: WebhookEventStatus,
    errorMessage?: string,
  ): Promise<void> {
    const adminDb = this.getPrivilegedClient();
    const { error } = await adminDb.rpc("finalize_stripe_webhook_event", {
      p_event_id: eventId,
      p_status: status,
      p_error_message: errorMessage ?? null,
    });

    if (error) {
      throw new Error(`Failed to finalize webhook event: ${error.message}`);
    }
  }

  async applySubscriptionUpdate(
    event: Stripe.Event,
    pageLimit?: number,
  ): Promise<{ status: string; planId?: string }> {
    const adminDb = this.getPrivilegedClient();
    let orgId: string | undefined;
    let subId: string | undefined;
    let custId: string | undefined;
    let planId: PlanTier = "pro";
    let status: string = "active";
    let periodStart: string = new Date().toISOString();
    let periodEnd: string = new Date(Date.now() + 30 * 86400 * 1000).toISOString();
    let cancelAtPeriodEnd = false;

    if (
      event.type === "customer.subscription.created" ||
      event.type === "customer.subscription.updated" ||
      event.type === "customer.subscription.deleted"
    ) {
      const sub = event.data.object as Stripe.Subscription;
      subId = sub.id;
      custId = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
      status = sub.status;
      cancelAtPeriodEnd = Boolean(sub.cancel_at_period_end);
      
      const metadata = sub.metadata || {};
      orgId = metadata.organizationId;
      if (metadata.planId && (metadata.planId === "pro" || metadata.planId === "team" || metadata.planId === "enterprise")) {
        planId = metadata.planId as PlanTier;
      }

      const subAny = sub as any;
      if (subAny.current_period_start) {
        periodStart = new Date(subAny.current_period_start * 1000).toISOString();
      }
      if (subAny.current_period_end) {
        periodEnd = new Date(subAny.current_period_end * 1000).toISOString();
      }
    } else if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      subId = typeof session.subscription === "string" ? session.subscription : undefined;
      custId = typeof session.customer === "string" ? session.customer : undefined;
      orgId = session.client_reference_id || session.metadata?.organizationId;
      if (session.metadata?.planId) {
        planId = session.metadata.planId as PlanTier;
      }
    }

    if (!orgId && custId) {
      // Look up orgId from existing subscription by stripe_customer_id
      const { data: existingSub } = await adminDb
        .from("subscriptions")
        .select("organization_id")
        .eq("stripe_customer_id", custId)
        .maybeSingle();

      if (existingSub) {
        orgId = existingSub.organization_id;
      }
    }

    if (!orgId) {
      throw new Error(
        `Unable to resolve organization ID for Stripe event ${event.id}`,
      );
    }

    const resolvedLimit = pageLimit ?? PLAN_LIMITS[planId].maxMonitoredPages;
    const eventCreatedAt = new Date(event.created * 1000).toISOString();

    const { data, error } = await adminDb.rpc(
      "apply_stripe_subscription_update_atomic",
      {
        p_org_id: orgId,
        p_sub_id: subId || null,
        p_cust_id: custId || "",
        p_plan_id: planId,
        p_status: status,
        p_period_start: periodStart,
        p_period_end: periodEnd,
        p_cancel_at_period_end: cancelAtPeriodEnd,
        p_event_created_at: eventCreatedAt,
        p_page_limit: resolvedLimit,
      },
    );

    if (error) {
      throw new Error(
        `Failed to apply atomic subscription update: ${error.message}`,
      );
    }

    return data as { status: string; planId?: string };
  }

  async handlePaymentFailure(event: Stripe.Event): Promise<void> {
    const adminDb = this.getPrivilegedClient();
    const invoice = event.data.object as Stripe.Invoice;
    const custId = typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id;
    const invoiceAny = invoice as any;
    const subId = typeof invoiceAny.subscription === "string" ? invoiceAny.subscription : invoiceAny.subscription?.id;

    if (!custId && !subId) {
      throw new Error(`Invoice has no customer or subscription: ${event.id}`);
    }

    const query = adminDb.from("subscriptions").update({
      status: "past_due",
      grace_period_until: new Date(Date.now() + 7 * 86400 * 1000).toISOString(),
      updated_at: new Date().toISOString(),
    });

    if (subId) {
      await query.eq("stripe_subscription_id", subId);
    } else if (custId) {
      await query.eq("stripe_customer_id", custId);
    }
  }
}
