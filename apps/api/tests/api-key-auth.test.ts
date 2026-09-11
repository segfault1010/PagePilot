import { describe, expect, it, vi } from "vitest";
import type { Request, Response, NextFunction } from "express";
import {
  createApiKeyAuthMiddleware,
  requireApiKey,
  requireApiKeyScope,
} from "../src/auth/api-key-auth.js";
import { hashApiKey } from "../src/api-keys/crypto.js";

describe("API Key Authentication & Scope Middleware", () => {
  const validSecret = "pp_live_valid1234567890abcdef1234567890abcdef";
  const validHash = hashApiKey(validSecret);

  function createMockReqRes(headers: Record<string, string> = {}) {
    const req = {
      headers,
      apiKey: undefined,
    } as unknown as Request;

    const resJson = vi.fn();
    const resStatus = vi.fn().mockReturnValue({ json: resJson });
    const res = {
      status: resStatus,
      json: resJson,
    } as unknown as Response;

    const next = vi.fn() as NextFunction;

    return { req, res, next, resStatus, resJson };
  }

  it("passes through to next handler when Authorization header is absent or non-api-key", async () => {
    const middleware = createApiKeyAuthMiddleware({
      lookupKey: vi.fn(),
    });

    const { req, res, next } = createMockReqRes({});
    await middleware(req, res, next);
    expect(next).toHaveBeenCalled();
    expect(req.apiKey).toBeUndefined();

    const { req: req2, res: res2, next: next2 } = createMockReqRes({
      authorization: "Bearer some.jwt.token",
    });
    await middleware(req2, res2, next2);
    expect(next2).toHaveBeenCalled();
    expect(req2.apiKey).toBeUndefined();
  });

  it("requireApiKey rejects request when apiKey is not attached with 401 UNAUTHENTICATED", () => {
    const requireAuth = requireApiKey();
    const { req, res, next, resStatus, resJson } = createMockReqRes();

    requireAuth(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(resStatus).toHaveBeenCalledWith(401);
    expect(resJson).toHaveBeenCalledWith(
      expect.objectContaining({
        error: expect.objectContaining({
          code: "UNAUTHENTICATED",
          message: "API key authentication required.",
        }),
      }),
    );
  });

  it("rejects unknown API key with 401 UNAUTHENTICATED / Invalid API key.", async () => {
    const mockLookup = vi.fn().mockResolvedValue(null);
    const middleware = createApiKeyAuthMiddleware({
      lookupKey: mockLookup,
    });

    const { req, res, next, resStatus, resJson } = createMockReqRes({
      authorization: `Bearer ${validSecret}`,
    });
    await middleware(req, res, next);

    expect(mockLookup).toHaveBeenCalledWith(validHash);
    expect(next).not.toHaveBeenCalled();
    expect(resStatus).toHaveBeenCalledWith(401);
    expect(resJson).toHaveBeenCalledWith(
      expect.objectContaining({
        error: expect.objectContaining({
          code: "UNAUTHENTICATED",
          message: "Invalid API key.",
        }),
      }),
    );
  });

  it("rejects revoked API key with 401 UNAUTHENTICATED / API key has been revoked.", async () => {
    const mockLookup = vi.fn().mockResolvedValue({
      id: "key-1",
      organization_id: "org-1",
      name: "Revoked Key",
      key_prefix: "pp_live_valid1234",
      key_hash: validHash,
      scopes: ["audits:trigger"],
      expires_at: null,
      revoked_at: new Date(Date.now() - 10000).toISOString(),
    });

    const middleware = createApiKeyAuthMiddleware({
      lookupKey: mockLookup,
    });

    const { req, res, next, resStatus, resJson } = createMockReqRes({
      authorization: `Bearer ${validSecret}`,
    });
    await middleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(resStatus).toHaveBeenCalledWith(401);
    expect(resJson).toHaveBeenCalledWith(
      expect.objectContaining({
        error: expect.objectContaining({
          code: "UNAUTHENTICATED",
          message: "API key has been revoked.",
        }),
      }),
    );
  });

  it("rejects expired API key with 401 UNAUTHENTICATED / API key has expired.", async () => {
    const mockLookup = vi.fn().mockResolvedValue({
      id: "key-1",
      organization_id: "org-1",
      name: "Expired Key",
      key_prefix: "pp_live_valid1234",
      key_hash: validHash,
      scopes: ["audits:trigger"],
      expires_at: new Date(Date.now() - 10000).toISOString(),
      revoked_at: null,
    });

    const middleware = createApiKeyAuthMiddleware({
      lookupKey: mockLookup,
    });

    const { req, res, next, resStatus, resJson } = createMockReqRes({
      authorization: `Bearer ${validSecret}`,
    });
    await middleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(resStatus).toHaveBeenCalledWith(401);
    expect(resJson).toHaveBeenCalledWith(
      expect.objectContaining({
        error: expect.objectContaining({
          code: "UNAUTHENTICATED",
          message: "API key has expired.",
        }),
      }),
    );
  });

  it("authenticates active API key, touches last_used_at, and attaches req.apiKey", async () => {
    const mockLookup = vi.fn().mockResolvedValue({
      id: "key-1",
      organization_id: "org-1",
      name: "Active Key",
      key_prefix: "pp_live_valid1234",
      key_hash: validHash,
      scopes: ["audits:trigger", "audits:read"],
      expires_at: new Date(Date.now() + 86400000).toISOString(),
      revoked_at: null,
    });
    const mockTouch = vi.fn().mockResolvedValue(undefined);

    const middleware = createApiKeyAuthMiddleware({
      lookupKey: mockLookup,
      touchLastUsed: mockTouch,
    });

    const { req, res, next } = createMockReqRes({
      authorization: `Bearer ${validSecret}`,
    });
    await middleware(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.apiKey).toEqual({
      id: "key-1",
      organizationId: "org-1",
      name: "Active Key",
      keyPrefix: "pp_live_valid1234",
      scopes: ["audits:trigger", "audits:read"],
    });
    expect(req.organizationId).toBe("org-1");
    expect(mockTouch).toHaveBeenCalledWith("key-1");
  });

  it("requireApiKeyScope allows request when required scope is present", () => {
    const scopeMiddleware = requireApiKeyScope("audits:trigger");
    const { req, res, next } = createMockReqRes();
    req.apiKey = {
      id: "key-1",
      organizationId: "org-1",
      name: "Active Key",
      keyPrefix: "pp_live_1234",
      scopes: ["audits:trigger"],
    };

    scopeMiddleware(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it("requireApiKeyScope rejects with 403 INSUFFICIENT_SCOPE when required scope is missing", () => {
    const scopeMiddleware = requireApiKeyScope("audits:trigger");
    const { req, res, next, resStatus, resJson } = createMockReqRes();
    req.apiKey = {
      id: "key-1",
      organizationId: "org-1",
      name: "Active Key",
      keyPrefix: "pp_live_1234",
      scopes: ["audits:read"],
    };

    scopeMiddleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(resStatus).toHaveBeenCalledWith(403);
    expect(resJson).toHaveBeenCalledWith(
      expect.objectContaining({
        error: expect.objectContaining({
          code: "INSUFFICIENT_SCOPE",
          message: expect.stringContaining("audits:trigger"),
        }),
      }),
    );
  });
});
