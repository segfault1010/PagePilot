import Stripe from "stripe";
import type {
  CheckoutSessionResponse,
  CustomerPortalSessionResponse,
} from "@pagepilot/contracts";

export interface CreateCheckoutSessionParams {
  organizationId: string;
  organizationName?: string;
  userEmail?: string;
  customerId?: string;
  planId: "pro" | "team";
  successUrl: string;
  cancelUrl: string;
}

export interface CreatePortalSessionParams {
  customerId: string;
  returnUrl: string;
}

export interface BillingProvider {
  createCheckoutSession(
    params: CreateCheckoutSessionParams,
  ): Promise<CheckoutSessionResponse>;
  createCustomerPortalSession(
    params: CreatePortalSessionParams,
  ): Promise<CustomerPortalSessionResponse>;
  cancelSubscription(subscriptionId: string): Promise<void>;
  verifyWebhookSignature(
    rawBody: string | Buffer,
    signature: string,
    secret: string,
  ): Stripe.Event;
}

export class StripeBillingProvider implements BillingProvider {
  private stripe: Stripe;

  constructor(apiKey: string) {
    this.stripe = new Stripe(apiKey);
  }

  async createCheckoutSession(
    params: CreateCheckoutSessionParams,
  ): Promise<CheckoutSessionResponse> {
    const priceId =
      params.planId === "team"
        ? process.env.STRIPE_TEAM_PRICE_ID || "price_team_monthly"
        : process.env.STRIPE_PRO_PRICE_ID || "price_pro_monthly";

    const sessionParams: Stripe.Checkout.SessionCreateParams = {
      mode: "subscription",
      payment_method_types: ["card"],
      line_items: [
        {
          price: priceId,
          quantity: 1,
        },
      ],
      success_url: params.successUrl,
      cancel_url: params.cancelUrl,
      client_reference_id: params.organizationId,
      metadata: {
        organizationId: params.organizationId,
        planId: params.planId,
      },
    };

    if (params.customerId) {
      sessionParams.customer = params.customerId;
    } else if (params.userEmail) {
      sessionParams.customer_email = params.userEmail;
    }

    const session = await this.stripe.checkout.sessions.create(sessionParams);

    if (!session.url) {
      throw new Error("Stripe did not return a checkout session URL.");
    }

    return {
      checkoutUrl: session.url,
      sessionId: session.id,
    };
  }

  async createCustomerPortalSession(
    params: CreatePortalSessionParams,
  ): Promise<CustomerPortalSessionResponse> {
    const session = await this.stripe.billingPortal.sessions.create({
      customer: params.customerId,
      return_url: params.returnUrl,
    });

    return {
      portalUrl: session.url,
    };
  }

  async cancelSubscription(subscriptionId: string): Promise<void> {
    try {
      await this.stripe.subscriptions.cancel(subscriptionId);
    } catch (err: any) {
      // If the subscription is already canceled (resource_missing or 404), consider it canceled
      if (err?.code === "resource_missing" || err?.statusCode === 404) {
        return;
      }
      throw err;
    }
  }

  verifyWebhookSignature(
    rawBody: string | Buffer,
    signature: string,
    secret: string,
  ): Stripe.Event {
    return this.stripe.webhooks.constructEvent(rawBody, signature, secret);
  }
}

export class MockBillingProvider implements BillingProvider {
  public mockSessionsCreated: any[] = [];
  public mockPortalsCreated: any[] = [];
  public mockSubscriptionsCanceled: string[] = [];
  public shouldFailCancel = false;
  public eventsToConstruct: Map<string, Stripe.Event> = new Map();

  async createCheckoutSession(
    params: CreateCheckoutSessionParams,
  ): Promise<CheckoutSessionResponse> {
    const sessionId = `cs_mock_${Date.now()}`;
    const url = `https://checkout.stripe.com/c/pay/${sessionId}`;
    this.mockSessionsCreated.push({ ...params, sessionId, url });
    return {
      checkoutUrl: url,
      sessionId,
    };
  }

  async createCustomerPortalSession(
    params: CreatePortalSessionParams,
  ): Promise<CustomerPortalSessionResponse> {
    const portalUrl = `https://billing.stripe.com/p/session/ps_mock_${Date.now()}`;
    this.mockPortalsCreated.push({ ...params, portalUrl });
    return {
      portalUrl,
    };
  }

  async cancelSubscription(subscriptionId: string): Promise<void> {
    if (this.shouldFailCancel) {
      throw new Error("Stripe network error: failed to cancel subscription");
    }
    this.mockSubscriptionsCanceled.push(subscriptionId);
  }

  verifyWebhookSignature(
    rawBody: string | Buffer,
    signature: string,
    secret: string,
  ): Stripe.Event {
    if (signature === "invalid_signature" || secret === "invalid_secret") {
      throw new Error("Invalid signature");
    }

    const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : rawBody;
    try {
      const parsed = JSON.parse(bodyStr);
      if (parsed && parsed.id && parsed.type) {
        return parsed as Stripe.Event;
      }
    } catch {
      // Fall through to error
    }

    throw new Error("Unable to parse event payload");
  }
}

