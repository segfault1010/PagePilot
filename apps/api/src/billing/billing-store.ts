import type Stripe from "stripe";
import type {
  BillingOverviewResponse,
  ClaimWebhookResult,
  SubscriptionEntity,
  WebhookEventStatus,
} from "@pagepilot/contracts";

export interface BillingStore {
  getSubscription(orgId: string): Promise<SubscriptionEntity | null>;
  getUsageOverview(orgId: string): Promise<BillingOverviewResponse>;
  claimWebhookEvent(
    event: Stripe.Event,
    leaseSeconds?: number,
  ): Promise<ClaimWebhookResult>;
  finalizeWebhookEvent(
    eventId: string,
    status: WebhookEventStatus,
    errorMessage?: string,
  ): Promise<void>;
  applySubscriptionUpdate(
    event: Stripe.Event,
    pageLimit?: number,
  ): Promise<{ status: string; planId?: string }>;
  handlePaymentFailure(event: Stripe.Event): Promise<void>;
}
