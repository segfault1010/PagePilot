import { z } from "zod";
import { isoDateTimeSchema } from "./audit-types.js";

export const PLAN_TIERS = ["free", "pro", "team", "enterprise"] as const;
export const planTierSchema = z.enum(PLAN_TIERS);
export type PlanTier = z.infer<typeof planTierSchema>;

export const SUBSCRIPTION_STATUSES = [
  "active",
  "trialing",
  "past_due",
  "canceled",
  "incomplete",
  "unpaid",
] as const;
export const subscriptionStatusSchema = z.enum(SUBSCRIPTION_STATUSES);
export type SubscriptionStatus = z.infer<typeof subscriptionStatusSchema>;

export const USAGE_METRICS = ["audit_runs"] as const;
export const usageMetricSchema = z.enum(USAGE_METRICS);
export type UsageMetric = z.infer<typeof usageMetricSchema>;

export interface PlanLimitDefinition {
  name: string;
  maxMonitoredPages: number;
  monthlyAuditRunsQuota: number;
  retentionDays: number;
  maxMembers: number;
  supportLevel: string;
}

export const PLAN_LIMITS: Record<PlanTier, PlanLimitDefinition> = {
  free: {
    name: "Free",
    maxMonitoredPages: 1,
    monthlyAuditRunsQuota: 10,
    retentionDays: 90,
    maxMembers: 1,
    supportLevel: "Community",
  },
  pro: {
    name: "Pro",
    maxMonitoredPages: 5,
    monthlyAuditRunsQuota: 100,
    retentionDays: 90,
    maxMembers: 5,
    supportLevel: "Standard",
  },
  team: {
    name: "Team",
    maxMonitoredPages: 25,
    monthlyAuditRunsQuota: 500,
    retentionDays: 365,
    maxMembers: 9999,
    supportLevel: "Priority",
  },
  enterprise: {
    name: "Enterprise",
    maxMonitoredPages: 999999,
    monthlyAuditRunsQuota: 999999,
    retentionDays: 730,
    maxMembers: 9999,
    supportLevel: "Dedicated / SAML",
  },
};

export const subscriptionSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  stripeCustomerId: z.string(),
  stripeSubscriptionId: z.string().nullable().optional(),
  planId: planTierSchema,
  status: subscriptionStatusSchema,
  currentPeriodStart: isoDateTimeSchema,
  currentPeriodEnd: isoDateTimeSchema,
  cancelAtPeriodEnd: z.boolean(),
  gracePeriodUntil: isoDateTimeSchema.nullable().optional(),
  stripeEventCreatedAt: isoDateTimeSchema.nullable().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type SubscriptionEntity = z.infer<typeof subscriptionSchema>;

export const usageRecordSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  metric: usageMetricSchema,
  periodStart: isoDateTimeSchema,
  periodEnd: isoDateTimeSchema,
  quantity: z.number().int().nonnegative(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type UsageRecordEntity = z.infer<typeof usageRecordSchema>;

export const billingOverviewResponseSchema = z.object({
  subscription: subscriptionSchema,
  limits: z.object({
    name: z.string(),
    maxMonitoredPages: z.number(),
    monthlyAuditRunsQuota: z.number(),
    retentionDays: z.number(),
    maxMembers: z.number(),
    supportLevel: z.string(),
  }),
  usage: z.object({
    activePagesCount: z.number().int().nonnegative(),
    monthlyAuditRunsCount: z.number().int().nonnegative(),
    periodStart: isoDateTimeSchema,
    periodEnd: isoDateTimeSchema,
  }),
  isPastDue: z.boolean(),
  isGracePeriodActive: z.boolean(),
  daysRemainingInGracePeriod: z.number().int().nullable(),
});
export type BillingOverviewResponse = z.infer<typeof billingOverviewResponseSchema>;

export const checkoutSessionRequestSchema = z.object({
  planId: z.enum(["pro", "team"]),
  successUrl: z.string().url().optional(),
  cancelUrl: z.string().url().optional(),
});
export type CheckoutSessionRequest = z.infer<typeof checkoutSessionRequestSchema>;

export const checkoutSessionResponseSchema = z.object({
  checkoutUrl: z.string().url(),
  sessionId: z.string(),
});
export type CheckoutSessionResponse = z.infer<typeof checkoutSessionResponseSchema>;

export const customerPortalSessionRequestSchema = z.object({
  returnUrl: z.string().url().optional(),
});
export type CustomerPortalSessionRequest = z.infer<typeof customerPortalSessionRequestSchema>;

export const customerPortalSessionResponseSchema = z.object({
  portalUrl: z.string().url(),
});
export type CustomerPortalSessionResponse = z.infer<typeof customerPortalSessionResponseSchema>;

export const WEBHOOK_EVENT_STATUSES = ["processing", "processed", "failed", "ignored"] as const;
export const webhookEventStatusSchema = z.enum(WEBHOOK_EVENT_STATUSES);
export type WebhookEventStatus = z.infer<typeof webhookEventStatusSchema>;

export const claimWebhookResultSchema = z.object({
  action: z.enum(["process", "skip_terminal", "in_flight", "reclaimed", "retry", "max_retries_exceeded"]),
  status: webhookEventStatusSchema.optional(),
  retryCount: z.number().int().optional(),
});
export type ClaimWebhookResult = z.infer<typeof claimWebhookResultSchema>;
