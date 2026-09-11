import request from "supertest";
import { describe, expect, it } from "vitest";
import type { ApiKey, CreateApiKeyRequest, Role } from "@pagepilot/contracts";
import { createApp } from "../src/http/app.js";
import { ApiKeyStore } from "../src/api-keys/api-key-store.js";
import { generateApiKey } from "../src/api-keys/crypto.js";

class InMemoryApiKeyStore extends ApiKeyStore {
  keys: Map<string, ApiKey & { keyHash: string }> = new Map();

  constructor() {
    super({} as any);
  }

  async listApiKeys(organizationId: string): Promise<ApiKey[]> {
    return Array.from(this.keys.values())
      .filter((k) => k.organizationId === organizationId)
      .map(({ keyHash, ...rest }) => rest);
  }

  async createApiKey(params: {
    organizationId: string;
    userId: string;
    input: CreateApiKeyRequest;
  }): Promise<{ apiKey: ApiKey; secretKey: string }> {
    const { secretKey, keyPrefix, keyHash } = generateApiKey();
    const id = `key-${Math.random().toString(36).substring(2, 9)}`;
    const now = new Date().toISOString();

    const apiKey: ApiKey = {
      id,
      organizationId: params.organizationId,
      name: params.input.name,
      keyPrefix,
      scopes: params.input.scopes,
      createdByUserId: params.userId,
      revokedByUserId: null,
      expiresAt: null,
      revokedAt: null,
      lastUsedAt: null,
      createdAt: now,
      updatedAt: now,
      status: "active",
    };

    this.keys.set(id, { ...apiKey, keyHash });
    return { apiKey, secretKey };
  }

  async getApiKeyById(organizationId: string, apiKeyId: string): Promise<ApiKey | null> {
    const key = this.keys.get(apiKeyId);
    if (!key || key.organizationId !== organizationId) return null;
    const { keyHash, ...rest } = key;
    return rest;
  }

  async revokeApiKey(organizationId: string, apiKeyId: string, userId: string): Promise<ApiKey> {
    const key = this.keys.get(apiKeyId);
    if (!key || key.organizationId !== organizationId) {
      throw new Error("API key not found.");
    }
    const now = new Date().toISOString();
    key.revokedAt = now;
    key.revokedByUserId = userId;
    key.status = "revoked";
    key.updatedAt = now;

    const { keyHash, ...rest } = key;
    return rest;
  }
}

describe("API Key Management Routes (/api/workspace/api-keys)", () => {
  const orgA = "11111111-1111-4111-8111-111111111111";

  const userOwner = { id: "user-owner-id", email: "owner@acme.com" };
  const userAdmin = { id: "user-admin-id", email: "admin@acme.com" };
  const userMember = { id: "user-member-id", email: "member@acme.com" };
  const userViewer = { id: "user-viewer-id", email: "viewer@acme.com" };

  function buildApp(store: ApiKeyStore) {
    const authMiddlewareOptions = {
      verifyToken: async (token: string) => {
        if (token === "token-owner") return userOwner;
        if (token === "token-admin") return userAdmin;
        if (token === "token-member") return userMember;
        if (token === "token-viewer") return userViewer;
        return null;
      },
      resolveWorkspace: async (user: { id: string; email?: string }) => {
        let role: Role = "viewer";
        if (user.id === userOwner.id) role = "owner";
        else if (user.id === userAdmin.id) role = "admin";
        else if (user.id === userMember.id) role = "member";
        else if (user.id === userViewer.id) role = "viewer";

        return {
          user: { id: user.id, email: user.email ?? "user@acme.com" },
          profile: null,
          organization: {
            id: orgA,
            name: "Acme Corp",
            slug: "acme-corp",
            createdBy: userOwner.id,
            createdAt: "2026-08-27T12:00:00.000Z",
            updatedAt: "2026-08-27T12:00:00.000Z",
          },
          membership: {
            id: `mem-${user.id}`,
            organizationId: orgA,
            userId: user.id,
            role,
            createdAt: "2026-08-27T12:00:00.000Z",
            updatedAt: "2026-08-27T12:00:00.000Z",
          },
          role,
        };
      },
    };

    return createApp({
      apiKeyStore: store,
      ...authMiddlewareOptions,
    });
  }

  it("allows admin/owner to create an API key, returning plaintext secret once", async () => {
    const store = new InMemoryApiKeyStore();
    const app = buildApp(store);

    const res = await request(app)
      .post("/api/workspace/api-keys")
      .set("Authorization", "Bearer token-admin")
      .send({
        name: "CI Pipeline Key",
        scopes: ["audits:trigger", "audits:read"],
        expiresInDays: 90,
      });

    expect(res.status).toBe(201);
    expect(res.body.apiKey).toBeDefined();
    expect(res.body.apiKey.name).toBe("CI Pipeline Key");
    expect(res.body.apiKey.keyPrefix.startsWith("pp_live_")).toBe(true);
    expect(res.body.apiKey.scopes).toEqual(["audits:trigger", "audits:read"]);
    expect(res.body.apiKey.status).toBe("active");
    expect(res.body.apiKey.keyHash).toBeUndefined(); // Never exposed!

    expect(res.body.secretKey).toBeDefined();
    expect(res.body.secretKey.startsWith("pp_live_")).toBe(true);
  });

  it("rejects invalid input on API key creation", async () => {
    const store = new InMemoryApiKeyStore();
    const app = buildApp(store);

    // Empty name
    const res1 = await request(app)
      .post("/api/workspace/api-keys")
      .set("Authorization", "Bearer token-admin")
      .send({
        name: "",
        scopes: ["audits:trigger"],
      });
    expect(res1.status).toBe(400);

    // Invalid scope
    const res2 = await request(app)
      .post("/api/workspace/api-keys")
      .set("Authorization", "Bearer token-admin")
      .send({
        name: "Test",
        scopes: ["invalid:scope"],
      });
    expect(res2.status).toBe(400);

    // Empty scopes
    const res3 = await request(app)
      .post("/api/workspace/api-keys")
      .set("Authorization", "Bearer token-admin")
      .send({
        name: "Test",
        scopes: [],
      });
    expect(res3.status).toBe(400);
  });

  it("lists API keys for admin/owner without exposing keyHash", async () => {
    const store = new InMemoryApiKeyStore();
    const app = buildApp(store);

    await store.createApiKey({
      organizationId: orgA,
      userId: userOwner.id,
      input: { name: "Key 1", scopes: ["audits:read"], expiresInDays: "30" },
    });
    await store.createApiKey({
      organizationId: orgA,
      userId: userAdmin.id,
      input: { name: "Key 2", scopes: ["projects:read"], expiresInDays: "30" },
    });

    const res = await request(app)
      .get("/api/workspace/api-keys")
      .set("Authorization", "Bearer token-owner");

    expect(res.status).toBe(200);
    expect(res.body.apiKeys).toHaveLength(2);
    expect(res.body.apiKeys[0].name).toBe("Key 1");
    expect(res.body.apiKeys[0].keyHash).toBeUndefined();
    expect(res.body.apiKeys[1].name).toBe("Key 2");
    expect(res.body.apiKeys[1].keyHash).toBeUndefined();
  });

  it("allows admin/owner to revoke an API key", async () => {
    const store = new InMemoryApiKeyStore();
    const app = buildApp(store);

    const { apiKey } = await store.createApiKey({
      organizationId: orgA,
      userId: userOwner.id,
      input: { name: "To Revoke", scopes: ["audits:trigger"], expiresInDays: "30" },
    });

    const res = await request(app)
      .delete(`/api/workspace/api-keys/${apiKey.id}`)
      .set("Authorization", "Bearer token-admin");

    expect(res.status).toBe(200);
    expect(res.body.apiKey.status).toBe("revoked");
    expect(res.body.apiKey.revokedAt).toBeTruthy();

    // Re-revoking returns 400
    const resAgain = await request(app)
      .delete(`/api/workspace/api-keys/${apiKey.id}`)
      .set("Authorization", "Bearer token-admin");
    expect(resAgain.status).toBe(400);
  });

  it("returns 404 when attempting to revoke non-existent API key", async () => {
    const store = new InMemoryApiKeyStore();
    const app = buildApp(store);

    const res = await request(app)
      .delete("/api/workspace/api-keys/non-existent-key")
      .set("Authorization", "Bearer token-admin");

    expect(res.status).toBe(404);
  });

  it("enforces strict role boundaries: member and viewer receive 403 FORBIDDEN", async () => {
    const store = new InMemoryApiKeyStore();
    const app = buildApp(store);

    const postMember = await request(app)
      .post("/api/workspace/api-keys")
      .set("Authorization", "Bearer token-member")
      .send({ name: "Member Key", scopes: ["audits:trigger"] });
    expect(postMember.status).toBe(403);

    const getViewer = await request(app)
      .get("/api/workspace/api-keys")
      .set("Authorization", "Bearer token-viewer");
    expect(getViewer.status).toBe(403);

    const deleteMember = await request(app)
      .delete("/api/workspace/api-keys/some-id")
      .set("Authorization", "Bearer token-member");
    expect(deleteMember.status).toBe(403);
  });

  it("rejects unauthenticated requests with 401", async () => {
    const store = new InMemoryApiKeyStore();
    const app = buildApp(store);

    const res = await request(app).get("/api/workspace/api-keys");
    expect(res.status).toBe(401);
  });
});
