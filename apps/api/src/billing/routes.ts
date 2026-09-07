import { Router } from "express";
import type { Request, Response } from "express";
import {
  API_ERROR_CODES,
  checkoutSessionRequestSchema,
  customerPortalSessionRequestSchema,
} from "@pagepilot/contracts";
import { requireAuth, requireOrgRole, requireWorkspace } from "../auth/middleware.js";
import type { BillingStore } from "./billing-store.js";
import { SupabaseBillingStore } from "./supabase-billing-store.js";
import { MockBillingProvider, StripeBillingProvider } from "./stripe-provider.js";
import type { BillingProvider } from "./stripe-provider.js";
import type { AuditLoggerService } from "../audit-logs/audit-logger-service.js";

export interface BillingRoutesOptions {
  getBillingStore?: (req: Request) => BillingStore;
  billingProvider?: BillingProvider;
  stripeWebhookSecret?: string;
  auditLogger?: AuditLoggerService;
}

export function createBillingRouter(options: BillingRoutesOptions = {}): Router {
  const router = Router();

  const getStore =
    options.getBillingStore ??
    ((req: Request) =>
      new SupabaseBillingStore(undefined, req.authToken));

  const getProvider = (): BillingProvider => {
    if (options.billingProvider) return options.billingProvider;
    const stripeKey = process.env.STRIPE_SECRET_KEY;
    if (stripeKey) {
      return new StripeBillingProvider(stripeKey);
    }
    return new MockBillingProvider();
  };

  function sendError(
    res: Response,
    status: number,
    code: string,
    message: string,
    retryable: boolean = false,
  ) {
    res.status(status).json({
      error: {
        code,
        message,
        retryable,
      },
    });
  }

  // 1. GET /api/billing/overview
  router.get(
    "/overview",
    requireAuth(),
    requireWorkspace(),
    async (req: Request, res: Response): Promise<void> => {
      try {
        const store = getStore(req);
        const overview = await store.getUsageOverview(req.workspace!.organization.id);
        res.status(200).json({ overview });
      } catch (err: any) {
        console.error("[billing/overview] error:", err);
        sendError(
          res,
          500,
          API_ERROR_CODES.internalError,
          "Failed to load billing overview.",
        );
      }
    },
  );

  // 2. POST /api/billing/checkout
  router.post(
    "/checkout",
    requireAuth(),
    requireWorkspace(),
    requireOrgRole(["owner", "admin"]),
    async (req: Request, res: Response): Promise<void> => {
      const parseResult = checkoutSessionRequestSchema.safeParse(req.body || {});
      if (!parseResult.success) {
        sendError(
          res,
          400,
          API_ERROR_CODES.badRequest,
          parseResult.error.issues[0]?.message || "Invalid checkout request.",
        );
        return;
      }

      try {
        const store = getStore(req);
        const sub = await store.getSubscription(req.workspace!.organization.id);
        const provider = getProvider();

        const origin = req.headers.origin || "http://localhost:5173";
        const successUrl =
          parseResult.data.successUrl || `${origin}/?billing=success`;
        const cancelUrl =
          parseResult.data.cancelUrl || `${origin}/?billing=cancel`;

        const session = await provider.createCheckoutSession({
          organizationId: req.workspace!.organization.id,
          organizationName: req.workspace!.organization.name,
          userEmail: req.user?.email,
          customerId: sub?.stripeCustomerId || undefined,
          planId: parseResult.data.planId,
          successUrl,
          cancelUrl,
        });

        res.status(200).json(session);
      } catch (err: any) {
        console.error("[billing/checkout] error:", err);
        sendError(
          res,
          500,
          API_ERROR_CODES.internalError,
          err.message || "Failed to create checkout session.",
        );
      }
    },
  );

  // 3. POST /api/billing/customer-portal
  router.post(
    "/customer-portal",
    requireAuth(),
    requireWorkspace(),
    requireOrgRole(["owner", "admin"]),
    async (req: Request, res: Response): Promise<void> => {
      const parseResult = customerPortalSessionRequestSchema.safeParse(req.body || {});
      if (!parseResult.success) {
        sendError(
          res,
          400,
          API_ERROR_CODES.badRequest,
          parseResult.error.issues[0]?.message || "Invalid customer portal request.",
        );
        return;
      }

      try {
        const store = getStore(req);
        const sub = await store.getSubscription(req.workspace!.organization.id);

        if (!sub || !sub.stripeCustomerId) {
          sendError(
            res,
            400,
            API_ERROR_CODES.badRequest,
            "No active Stripe customer found for this workspace. Please subscribe first.",
          );
          return;
        }

        const provider = getProvider();
        const origin = req.headers.origin || "http://localhost:5173";
        const returnUrl = parseResult.data.returnUrl || `${origin}/?billing=portal`;

        const portal = await provider.createCustomerPortalSession({
          customerId: sub.stripeCustomerId,
          returnUrl,
        });

        res.status(200).json(portal);
      } catch (err: any) {
        console.error("[billing/customer-portal] error:", err);
        sendError(
          res,
          500,
          API_ERROR_CODES.internalError,
          err.message || "Failed to create customer portal session.",
        );
      }
    },
  );

  return router;
}

export function createStripeWebhookHandler(
  options: BillingRoutesOptions = {},
) {
  const getStore =
    options.getBillingStore ??
    (() => new SupabaseBillingStore());

  const getProvider = (): BillingProvider => {
    if (options.billingProvider) return options.billingProvider;
    const stripeKey = process.env.STRIPE_SECRET_KEY;
    if (stripeKey) {
      return new StripeBillingProvider(stripeKey);
    }
    return new MockBillingProvider();
  };

  return async (req: Request, res: Response): Promise<void> => {
    const signature = req.headers["stripe-signature"];
    if (!signature || typeof signature !== "string") {
      res.status(400).json({ error: "Missing stripe-signature header." });
      return;
    }

    const secret =
      options.stripeWebhookSecret ||
      process.env.STRIPE_WEBHOOK_SECRET ||
      "whsec_test_mock_secret";

    let event: any;
    const provider = getProvider();

    try {
      const rawBody = (req as any).rawBody || req.body;
      event = provider.verifyWebhookSignature(rawBody, signature, secret);
    } catch (err: any) {
      console.error("[stripe-webhook] signature verification failed:", err.message);
      res.status(400).json({ error: `Webhook signature verification failed: ${err.message}` });
      return;
    }

    const store = getStore(req);

    // 1. Atomically claim event with bounded lease
    let claimResult: any;
    try {
      claimResult = await store.claimWebhookEvent(event, 60);
    } catch (claimErr: any) {
      console.error("[stripe-webhook] claim error:", claimErr.message);
      res.status(500).json({ error: "Failed to claim webhook event." });
      return;
    }

    // 2. Terminal events return 200 immediately without reprocessing
    if (claimResult.action === "skip_terminal") {
      res.status(200).json({ received: true, action: "skipped_duplicate" });
      return;
    }

    // 3. In-flight active lease returns 503 so Stripe will retry
    if (claimResult.action === "in_flight") {
      res.status(503).json({ error: "Event currently being processed by another worker. Retry later." });
      return;
    }

    if (claimResult.action === "max_retries_exceeded") {
      res.status(500).json({ error: "Max retries exceeded for this event." });
      return;
    }

    // 4. Process event and apply mutation
    try {
      let mutationResult: { status: string; planId?: string } = { status: "applied" };

      if (
        event.type === "customer.subscription.created" ||
        event.type === "customer.subscription.updated" ||
        event.type === "customer.subscription.deleted" ||
        event.type === "checkout.session.completed"
      ) {
        mutationResult = await store.applySubscriptionUpdate(event);
      } else if (event.type === "invoice.payment_failed") {
        await store.handlePaymentFailure(event);
      }

      // 5. Finalize status strictly after successful mutation
      const finalStatus = mutationResult.status === "ignored" ? "ignored" : "processed";
      await store.finalizeWebhookEvent(event.id, finalStatus);

      if (options.auditLogger && mutationResult.status !== "ignored") {
        const orgId = (event.data?.object?.metadata?.organizationId ||
          event.data?.object?.client_reference_id ||
          event.organizationId ||
          "") as string;
        if (orgId) {
          await options.auditLogger.log({
            organizationId: orgId,
            actorUserId: null,
            actorRole: "system",
            action: "billing.subscription_changed",
            entityType: "subscription",
            entityId: event.data?.object?.id || event.id,
            details: {
              eventType: event.type,
              planId: mutationResult.planId ?? null,
              status: finalStatus,
            },
            ipAddress: req.ip || null,
            userAgent: (req.headers["user-agent"] as string) || "Stripe-Webhook",
          });
        }
      }

      res.status(200).json({ received: true, action: finalStatus });
    } catch (procErr: any) {
      console.error("[stripe-webhook] mutation failed:", procErr);
      // Mark as failed so it can be retried, and return 500 to trigger Stripe retry
      try {
        await store.finalizeWebhookEvent(event.id, "failed", procErr.message);
      } catch (finalizeErr) {
        console.error("[stripe-webhook] failed to mark event as failed:", finalizeErr);
      }
      res.status(500).json({ error: `Mutation failed: ${procErr.message}` });
    }
  };
}
