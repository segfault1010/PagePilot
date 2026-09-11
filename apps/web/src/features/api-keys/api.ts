import type {
  ApiKey,
  CreateApiKeyRequest,
  CreateApiKeyResponse,
} from "@pagepilot/contracts";
import { getSupabaseClient } from "../auth/supabase-client.js";

export class ApiKeyApiClientError extends Error {
  public code: string;
  public status: number;

  constructor(message: string, code: string = "API_KEY_ERROR", status: number = 400) {
    super(message);
    this.name = "ApiKeyApiClientError";
    this.code = code;
    this.status = status;
  }
}

async function getAuthHeaders(): Promise<HeadersInit> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new ApiKeyApiClientError(
      "Supabase client is not available.",
      "UNAUTHENTICATED",
      401,
    );
  }
  const session = (await supabase.auth.getSession()).data.session;
  if (!session?.access_token) {
    throw new ApiKeyApiClientError(
      "You must be signed in to manage API keys.",
      "UNAUTHENTICATED",
      401,
    );
  }
  return {
    Authorization: `Bearer ${session.access_token}`,
    "Content-Type": "application/json",
  };
}

export async function listApiKeys(): Promise<{ apiKeys: ApiKey[] }> {
  const headers = await getAuthHeaders();
  const res = await fetch("/api/workspace/api-keys", {
    method: "GET",
    headers,
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiKeyApiClientError(
      payload?.error?.message || "Failed to load API keys.",
      payload?.error?.code || "INTERNAL_ERROR",
      res.status,
    );
  }

  return payload;
}

export async function createApiKey(input: CreateApiKeyRequest): Promise<CreateApiKeyResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch("/api/workspace/api-keys", {
    method: "POST",
    headers,
    body: JSON.stringify(input),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiKeyApiClientError(
      payload?.error?.message || "Failed to create API key.",
      payload?.error?.code || "INTERNAL_ERROR",
      res.status,
    );
  }

  return payload;
}

export async function revokeApiKey(id: string): Promise<{ apiKey: ApiKey }> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/workspace/api-keys/${id}`, {
    method: "DELETE",
    headers,
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiKeyApiClientError(
      payload?.error?.message || "Failed to revoke API key.",
      payload?.error?.code || "INTERNAL_ERROR",
      res.status,
    );
  }

  return payload;
}
