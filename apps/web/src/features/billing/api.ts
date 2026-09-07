import type {
  BillingOverviewResponse,
  CheckoutSessionResponse,
  CustomerPortalSessionResponse,
} from "@pagepilot/contracts";
import { getSupabaseClient } from "../auth/supabase-client.js";

export class BillingApiClientError extends Error {
  public code: string;
  public status: number;

  constructor(message: string, code: string = "BILLING_ERROR", status: number = 400) {
    super(message);
    this.name = "BillingApiClientError";
    this.code = code;
    this.status = status;
  }
}

async function getAuthHeaders(): Promise<HeadersInit> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new BillingApiClientError(
      "Supabase client is not available.",
      "UNAUTHENTICATED",
      401,
    );
  }
  const session = (await supabase.auth.getSession()).data.session;
  if (!session?.access_token) {
    throw new BillingApiClientError(
      "You must be signed in to access billing features.",
      "UNAUTHENTICATED",
      401,
    );
  }
  return {
    Authorization: `Bearer ${session.access_token}`,
    "Content-Type": "application/json",
  };
}

export async function getBillingOverview(): Promise<BillingOverviewResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch("/api/billing/overview", {
    method: "GET",
    headers,
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BillingApiClientError(
      body.error?.message || "Failed to load billing overview.",
      body.error?.code || "BILLING_ERROR",
      res.status,
    );
  }

  return body.overview;
}

export async function createCheckoutSession(
  planId: "pro" | "team",
  successUrl?: string,
  cancelUrl?: string,
): Promise<CheckoutSessionResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch("/api/billing/checkout", {
    method: "POST",
    headers,
    body: JSON.stringify({ planId, successUrl, cancelUrl }),
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BillingApiClientError(
      body.error?.message || "Failed to create checkout session.",
      body.error?.code || "CHECKOUT_ERROR",
      res.status,
    );
  }

  return body;
}

export async function createCustomerPortalSession(
  returnUrl?: string,
): Promise<CustomerPortalSessionResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch("/api/billing/customer-portal", {
    method: "POST",
    headers,
    body: JSON.stringify({ returnUrl }),
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new BillingApiClientError(
      body.error?.message || "Failed to open customer portal.",
      body.error?.code || "PORTAL_ERROR",
      res.status,
    );
  }

  return body;
}
