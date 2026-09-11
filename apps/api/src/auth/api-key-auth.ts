import type { NextFunction, Request, Response } from "express";
import type { ApiKeyScope } from "@pagepilot/contracts";
import { hashApiKey } from "../api-keys/crypto.js";
import { ApiKeyStore } from "../api-keys/api-key-store.js";

import type { ApiKeyRow } from "../api-keys/api-key-store.js";

export interface AuthenticatedApiKey {
  id: string;
  organizationId: string;
  name: string;
  keyPrefix: string;
  scopes: ApiKeyScope[];
}

declare global {
  namespace Express {
    interface Request {
      apiKey?: AuthenticatedApiKey;
      organizationId?: string;
    }
  }
}

export interface ApiKeyAuthOptions {
  store?: ApiKeyStore;
  lookupKey?: (hash: string) => Promise<ApiKeyRow | null>;
  touchLastUsed?: (id: string) => Promise<void>;
}

export function createApiKeyAuthMiddleware(options: ApiKeyAuthOptions = {}) {
  let lazyStore: ApiKeyStore | null = options.store ?? null;
  const getStore = () => {
    if (!lazyStore) {
      lazyStore = new ApiKeyStore();
    }
    return lazyStore;
  };

  const lookupFn = options.lookupKey ?? ((hash: string) => getStore().findApiKeyByHash(hash));
  const touchFn = options.touchLastUsed ?? ((id: string) => getStore().touchLastUsed(id));

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const authHeader = req.headers.authorization;
    if (!authHeader || typeof authHeader !== "string") {
      next();
      return;
    }

    const match = /^Bearer\s+(pp_(?:live|test)_[A-Za-z0-9_-]+)$/.exec(authHeader.trim());
    if (!match) {
      // Not an API key token (e.g., Supabase JWT or invalid header format)
      next();
      return;
    }

    const token = match[1];
    const keyHash = hashApiKey(token);

    try {
      const keyRow = await lookupFn(keyHash);
      if (!keyRow) {
        res.status(401).json({
          error: {
            code: "UNAUTHENTICATED",
            message: "Invalid API key.",
            retryable: false,
          },
        });
        return;
      }

      if (keyRow.revoked_at) {
        res.status(401).json({
          error: {
            code: "UNAUTHENTICATED",
            message: "API key has been revoked.",
            retryable: false,
          },
        });
        return;
      }

      if (keyRow.expires_at && new Date(keyRow.expires_at).getTime() <= Date.now()) {
        res.status(401).json({
          error: {
            code: "UNAUTHENTICATED",
            message: "API key has expired.",
            retryable: false,
          },
        });
        return;
      }

      req.apiKey = {
        id: keyRow.id,
        organizationId: keyRow.organization_id,
        name: keyRow.name,
        keyPrefix: keyRow.key_prefix,
        scopes: keyRow.scopes as ApiKeyScope[],
      };
      req.organizationId = keyRow.organization_id;

      // Asynchronously touch last_used_at
      Promise.resolve(touchFn(keyRow.id)).catch((err) => {
        console.error("[api-key-auth] failed to touch last_used_at:", err);
      });

      next();
    } catch (err) {
      console.error("[api-key-auth] unexpected authentication error:", err);
      res.status(500).json({
        error: {
          code: "INTERNAL_ERROR",
          message: "Internal authentication error.",
          retryable: true,
        },
      });
    }
  };
}

export function requireApiKey(options: { scope?: ApiKeyScope } = {}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.apiKey) {
      res.status(401).json({
        error: {
          code: "UNAUTHENTICATED",
          message: "API key authentication required.",
          retryable: false,
        },
      });
      return;
    }

    if (options.scope && !req.apiKey.scopes.includes(options.scope)) {
      res.status(403).json({
        error: {
          code: "INSUFFICIENT_SCOPE",
          message: `API key lacks required scope '${options.scope}'.`,
          retryable: false,
        },
      });
      return;
    }

    next();
  };
}

export function requireApiKeyScope(scope: ApiKeyScope) {
  return requireApiKey({ scope });
}
