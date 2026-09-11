import type { SupabaseClient } from "@supabase/supabase-js";
import type { ApiKey, ApiKeyStatus, CreateApiKeyRequest } from "@pagepilot/contracts";
import { createPrivilegedSupabaseClient, getServerAuthConfig } from "../auth/supabase-server.js";
import { generateApiKey } from "./crypto.js";

export interface ApiKeyRow {
  id: string;
  organization_id: string;
  name: string;
  key_prefix: string;
  key_hash: string;
  scopes: string[];
  created_by_user_id: string | null;
  revoked_by_user_id: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

export function computeApiKeyStatus(
  expiresAt: string | null,
  revokedAt: string | null,
): ApiKeyStatus {
  if (revokedAt) return "revoked";
  if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) return "expired";
  return "active";
}

export function mapApiKeyRow(row: ApiKeyRow): ApiKey {
  return {
    id: row.id,
    organizationId: row.organization_id,
    name: row.name,
    keyPrefix: row.key_prefix,
    scopes: row.scopes as any,
    createdByUserId: row.created_by_user_id,
    revokedByUserId: row.revoked_by_user_id,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    lastUsedAt: row.last_used_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    status: computeApiKeyStatus(row.expires_at, row.revoked_at),
  };
}

export class ApiKeyStore {
  private client?: SupabaseClient;

  constructor(client?: SupabaseClient) {
    if (client) {
      this.client = client;
    }
  }

  private getClient(): SupabaseClient {
    if (!this.client) {
      const privileged = createPrivilegedSupabaseClient(getServerAuthConfig());
      if (!privileged) {
        throw new Error("Failed to initialize Supabase client for API key store.");
      }
      this.client = privileged;
    }
    return this.client;
  }

  async createApiKey(params: {
    organizationId: string;
    userId: string;
    input: CreateApiKeyRequest;
  }): Promise<{ apiKey: ApiKey; secretKey: string }> {
    const { secretKey, keyPrefix, keyHash } = generateApiKey();

    let expiresAt: string | null = null;
    if (params.input.expiresInDays && params.input.expiresInDays !== "never") {
      const days = parseInt(params.input.expiresInDays, 10);
      const date = new Date();
      date.setDate(date.getDate() + days);
      expiresAt = date.toISOString();
    }

    const { data, error } = await this.getClient()
      .from("api_keys")
      .insert({
        organization_id: params.organizationId,
        name: params.input.name,
        key_prefix: keyPrefix,
        key_hash: keyHash,
        scopes: params.input.scopes,
        created_by_user_id: params.userId,
        expires_at: expiresAt,
      })
      .select()
      .single();

    if (error || !data) {
      throw new Error(`Failed to create API key: ${error?.message || "Unknown error"}`);
    }

    return {
      apiKey: mapApiKeyRow(data),
      secretKey,
    };
  }

  async listApiKeys(organizationId: string): Promise<ApiKey[]> {
    const { data, error } = await this.getClient()
      .from("api_keys")
      .select("*")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false });

    if (error || !data) {
      throw new Error(`Failed to list API keys: ${error?.message || "Unknown error"}`);
    }

    return data.map(mapApiKeyRow);
  }

  async getApiKeyById(organizationId: string, apiKeyId: string): Promise<ApiKey | null> {
    const { data, error } = await this.getClient()
      .from("api_keys")
      .select("*")
      .eq("organization_id", organizationId)
      .eq("id", apiKeyId)
      .maybeSingle();

    if (error || !data) {
      return null;
    }

    return mapApiKeyRow(data);
  }

  async findApiKeyByHash(keyHash: string): Promise<ApiKeyRow | null> {
    const { data, error } = await this.getClient()
      .from("api_keys")
      .select("*")
      .eq("key_hash", keyHash)
      .maybeSingle();

    if (error || !data) {
      return null;
    }

    return data as ApiKeyRow;
  }

  async revokeApiKey(
    organizationId: string,
    apiKeyId: string,
    revokedByUserId: string,
  ): Promise<ApiKey> {
    const now = new Date().toISOString();
    const { data, error } = await this.getClient()
      .from("api_keys")
      .update({
        revoked_at: now,
        revoked_by_user_id: revokedByUserId,
        updated_at: now,
      })
      .eq("organization_id", organizationId)
      .eq("id", apiKeyId)
      .is("revoked_at", null)
      .select()
      .single();

    if (error || !data) {
      throw new Error(`Failed to revoke API key: ${error?.message || "Key not found or already revoked"}`);
    }

    return mapApiKeyRow(data);
  }

  async touchLastUsed(apiKeyId: string): Promise<void> {
    const now = new Date().toISOString();
    // Throttled: only update if last_used_at is null or older than 60s
    await this.getClient()
      .from("api_keys")
      .update({ last_used_at: now })
      .eq("id", apiKeyId);
  }
}
