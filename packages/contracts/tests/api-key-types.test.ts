import { describe, expect, it } from "vitest";
import {
  API_KEY_SCOPES,
  API_KEY_STATUSES,
  AUDIT_RUN_EXECUTION_MODES,
  apiKeyScopeSchema,
  apiKeyStatusSchema,
  auditRunExecutionModeSchema,
  apiKeySchema,
  createApiKeyRequestSchema,
  createApiKeyResponseSchema,
  listApiKeysResponseSchema,
  revokeApiKeyResponseSchema,
  programmaticAuditRequestSchema,
  programmaticAuditResponseSchema,
  programmaticAuditListQuerySchema,
  programmaticAuditListResponseSchema,
  programmaticProjectListResponseSchema,
  apiKeyExportSchema,
  workspaceExportPayloadSchema,
} from "../src/index.js";

describe("API Key & Programmatic Audit Contracts", () => {
  it("defines correct scopes, statuses, and execution modes", () => {
    expect(API_KEY_SCOPES).toEqual([
      "audits:trigger",
      "audits:read",
      "projects:read",
    ]);
    expect(API_KEY_STATUSES).toEqual(["active", "revoked", "expired"]);
    expect(AUDIT_RUN_EXECUTION_MODES).toEqual(["async", "sync"]);

    expect(apiKeyScopeSchema.parse("audits:trigger")).toBe("audits:trigger");
    expect(() => apiKeyScopeSchema.parse("admin:all")).toThrow();

    expect(auditRunExecutionModeSchema.parse("async")).toBe("async");
    expect(auditRunExecutionModeSchema.parse("sync")).toBe("sync");
    expect(() => auditRunExecutionModeSchema.parse("parallel")).toThrow();
  });

  describe("apiKeySchema", () => {
    it("validates valid API key representation without hash", () => {
      const validKey = {
        id: "11111111-1111-4111-8111-111111111111",
        organizationId: "22222222-2222-4222-8222-222222222222",
        name: "CI/CD Pipeline Key",
        keyPrefix: "pp_live_aB3xY9k2",
        scopes: ["audits:trigger", "audits:read"],
        createdByUserId: "33333333-3333-4333-8333-333333333333",
        revokedByUserId: null,
        expiresAt: "2026-12-31T23:59:59.000Z",
        revokedAt: null,
        lastUsedAt: "2026-09-14T10:00:00.000Z",
        createdAt: "2026-09-14T09:00:00.000Z",
        updatedAt: "2026-09-14T09:00:00.000Z",
        status: "active",
      };

      const parsed = apiKeySchema.parse(validKey);
      expect(parsed.name).toBe("CI/CD Pipeline Key");
      expect(parsed.keyPrefix).toBe("pp_live_aB3xY9k2");
      expect(parsed.scopes).toContain("audits:trigger");
    });

    it("rejects invalid key prefix or missing fields", () => {
      expect(() =>
        apiKeySchema.parse({
          id: "not-a-uuid",
          organizationId: "22222222-2222-4222-8222-222222222222",
          name: "Test",
          keyPrefix: "short",
          scopes: [],
          status: "active",
          createdAt: "2026-09-14T00:00:00Z",
          updatedAt: "2026-09-14T00:00:00Z",
        }),
      ).toThrow();
    });
  });

  describe("createApiKeyRequestSchema", () => {
    it("validates request with name, scopes, and default expiration", () => {
      const payload = {
        name: "GitHub Actions",
        scopes: ["audits:trigger"],
      };

      const parsed = createApiKeyRequestSchema.parse(payload);
      expect(parsed.name).toBe("GitHub Actions");
      expect(parsed.scopes).toEqual(["audits:trigger"]);
      expect(parsed.expiresInDays).toBe("never");
    });

    it("rejects empty name or empty scopes", () => {
      expect(() =>
        createApiKeyRequestSchema.parse({
          name: "   ",
          scopes: ["audits:trigger"],
        }),
      ).toThrow();

      expect(() =>
        createApiKeyRequestSchema.parse({
          name: "Valid Name",
          scopes: [],
        }),
      ).toThrow();
    });
  });

  describe("createApiKeyResponseSchema", () => {
    it("validates response with apiKey and secretKey", () => {
      const response = {
        apiKey: {
          id: "11111111-1111-4111-8111-111111111111",
          organizationId: "22222222-2222-4222-8222-222222222222",
          name: "Deploy Key",
          keyPrefix: "pp_live_12345678",
          scopes: ["audits:trigger"],
          createdAt: "2026-09-14T00:00:00Z",
          updatedAt: "2026-09-14T00:00:00Z",
          status: "active",
        },
        secretKey: "pp_live_abcdefghijklmnopqrstuvwxyz0123456789_ABCDEFG",
      };

      const parsed = createApiKeyResponseSchema.parse(response);
      expect(parsed.secretKey).toBe(response.secretKey);
    });
  });

  describe("programmaticAuditRequestSchema & programmaticAuditResponseSchema", () => {
    it("validates valid programmatic audit trigger request", () => {
      const valid = {
        url: "https://example.com/pricing",
        projectId: "11111111-1111-4111-8111-111111111111",
      };
      const parsed = programmaticAuditRequestSchema.parse(valid);
      expect(parsed.url).toBe("https://example.com/pricing");
      expect(parsed.projectId).toBe(valid.projectId);
    });

    it("rejects non-URL strings", () => {
      expect(() =>
        programmaticAuditRequestSchema.parse({
          url: "not-a-valid-url",
        }),
      ).toThrow();
    });

    it("validates programmatic audit response with execution mode", () => {
      const res = {
        auditRun: {
          id: "11111111-1111-4111-8111-111111111111",
          organizationId: "22222222-2222-4222-8222-222222222222",
          projectId: "33333333-3333-4333-8333-333333333333",
          monitoredPageId: "44444444-4444-4444-8444-444444444444",
          targetUrl: "https://example.com/pricing",
          invocationType: "api",
          executionMode: "async",
          status: "queued",
          createdAt: "2026-09-14T00:00:00Z",
          updatedAt: "2026-09-14T00:00:00Z",
        },
        isIdempotentReplay: false,
        statusUrl: "/api/v1/audits/11111111-1111-4111-8111-111111111111",
      };

      const parsed = programmaticAuditResponseSchema.parse(res);
      expect(parsed.auditRun.executionMode).toBe("async");
      expect(parsed.isIdempotentReplay).toBe(false);
    });
  });

  describe("apiKeyExportSchema & workspaceExportPayloadSchema", () => {
    it("validates apiKeyExportSchema without keyHash", () => {
      const exportItem = {
        id: "11111111-1111-4111-8111-111111111111",
        organizationId: "22222222-2222-4222-8222-222222222222",
        name: "Exported Key",
        keyPrefix: "pp_live_abcdefgh",
        scopes: ["audits:trigger", "audits:read"],
        createdAt: "2026-09-14T00:00:00Z",
        updatedAt: "2026-09-14T00:00:00Z",
      };

      const parsed = apiKeyExportSchema.parse(exportItem);
      expect(parsed.name).toBe("Exported Key");
      expect((parsed as any).keyHash).toBeUndefined();
    });

    it("verifies apiKeys field exists in workspaceExportPayloadSchema", () => {
      expect(workspaceExportPayloadSchema.shape.apiKeys).toBeDefined();
    });
  });

  describe("API Response & Query Schemas", () => {
    it("validates apiKeyStatusSchema", () => {
      expect(apiKeyStatusSchema.parse("active")).toBe("active");
      expect(apiKeyStatusSchema.parse("revoked")).toBe("revoked");
      expect(apiKeyStatusSchema.parse("expired")).toBe("expired");
    });

    it("validates listApiKeysResponseSchema and revokeApiKeyResponseSchema", () => {
      const listRes = listApiKeysResponseSchema.parse({ apiKeys: [] });
      expect(listRes.apiKeys).toEqual([]);

      const revokeRes = revokeApiKeyResponseSchema.parse({
        apiKey: {
          id: "11111111-1111-4111-8111-111111111111",
          organizationId: "22222222-2222-4222-8222-222222222222",
          name: "Revoked",
          keyPrefix: "pp_live_12345678",
          scopes: ["audits:trigger"],
          status: "revoked",
          createdAt: "2026-09-14T00:00:00Z",
          updatedAt: "2026-09-14T00:00:00Z",
        },
      });
      expect(revokeRes.apiKey.status).toBe("revoked");
    });

    it("validates programmatic queries and list responses", () => {
      const query = programmaticAuditListQuerySchema.parse({ limit: "25", offset: "0" });
      expect(query.limit).toBe(25);
      expect(query.offset).toBe(0);

      const auditList = programmaticAuditListResponseSchema.parse({
        audits: [],
        total: 0,
        limit: 25,
        offset: 0,
      });
      expect(auditList.total).toBe(0);

      const projList = programmaticProjectListResponseSchema.parse({
        projects: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            name: "Landing Project",
            slug: "landing-project",
            createdAt: "2026-09-14T00:00:00Z",
            updatedAt: "2026-09-14T00:00:00Z",
            pages: [],
          },
        ],
      });
      expect(projList.projects).toHaveLength(1);
    });
  });
});

