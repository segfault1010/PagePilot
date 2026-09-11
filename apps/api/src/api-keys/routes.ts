import { Router } from "express";
import type { Request, Response } from "express";
import {
  createApiKeyRequestSchema,
} from "@pagepilot/contracts";
import { requireOrgRole } from "../auth/middleware.js";
import { AuditLoggerService, extractAuditContext } from "../audit-logs/audit-logger-service.js";
import { ApiKeyStore } from "./api-key-store.js";

export interface ApiKeyRouterOptions {
  store?: ApiKeyStore;
  auditLogger?: AuditLoggerService;
}

export function createApiKeyRouter(options: ApiKeyRouterOptions = {}): Router {
  const router = Router();

  function resolveStore(): ApiKeyStore {
    return options.store ?? new ApiKeyStore();
  }

  function sendError(res: Response, status: number, code: string, message: string) {
    res.status(status).json({
      error: {
        code,
        message,
        retryable: false,
      },
    });
  }

  // GET /api/workspace/api-keys (List keys for current organization)
  router.get(
    "/api-keys",
    requireOrgRole(["admin", "owner"]),
    async (req: Request, res: Response): Promise<void> => {
      try {
        const store = resolveStore();
        const organizationId = req.workspace!.organization.id;
        const apiKeys = await store.listApiKeys(organizationId);
        res.json({ apiKeys });
      } catch (err: any) {
        console.error("[api-keys] list error:", err);
        sendError(res, 500, "INTERNAL_ERROR", "Failed to list API keys.");
      }
    },
  );

  // POST /api/workspace/api-keys (Create a new API key)
  router.post(
    "/api-keys",
    requireOrgRole(["admin", "owner"]),
    async (req: Request, res: Response): Promise<void> => {
      try {
        const parsed = createApiKeyRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          sendError(res, 400, "BAD_REQUEST", parsed.error.issues[0]?.message || "Invalid input.");
          return;
        }

        const organizationId = req.workspace!.organization.id;
        const userId = req.user!.id;
        const store = resolveStore();

        const result = await store.createApiKey({
          organizationId,
          userId,
          input: parsed.data,
        });

        // Audit log (Task 7.2 contract): zero secret or hash logged
        if (options.auditLogger) {
          const auditCtx = extractAuditContext(req);
          await options.auditLogger.log({
            organizationId,
            actorUserId: userId,
            actorRole: req.workspace!.role,
            action: "api_key.created",
            entityType: "api_key",
            entityId: result.apiKey.id,
            details: {
              name: result.apiKey.name,
              keyPrefix: result.apiKey.keyPrefix,
              scopes: result.apiKey.scopes,
              expiresAt: result.apiKey.expiresAt,
            },
            ipAddress: auditCtx.ipAddress,
            userAgent: auditCtx.userAgent,
          }).catch((err) => console.error("[api-keys] audit log error:", err));
        }

        res.status(201).json(result);
      } catch (err: any) {
        console.error("[api-keys] creation error:", err);
        sendError(res, 500, "INTERNAL_ERROR", err.message || "Failed to create API key.");
      }
    },
  );

  // DELETE /api/workspace/api-keys/:id (Revoke an API key)
  router.delete(
    "/api-keys/:id",
    requireOrgRole(["admin", "owner"]),
    async (req: Request, res: Response): Promise<void> => {
      try {
        const apiKeyId = Array.isArray(req.params.id) ? req.params.id[0] : (req.params.id as string);
        const organizationId = req.workspace!.organization.id;
        const userId = req.user!.id;
        const store = resolveStore();

        const existingKey = await store.getApiKeyById(organizationId, apiKeyId);
        if (!existingKey) {
          sendError(res, 404, "NOT_FOUND", "API key not found.");
          return;
        }

        if (existingKey.status === "revoked") {
          sendError(res, 400, "BAD_REQUEST", "API key is already revoked.");
          return;
        }

        const revokedKey = await store.revokeApiKey(organizationId, apiKeyId, userId);

        // Audit log (Task 7.2 contract)
        if (options.auditLogger) {
          const auditCtx = extractAuditContext(req);
          await options.auditLogger.log({
            organizationId,
            actorUserId: userId,
            actorRole: req.workspace!.role,
            action: "api_key.revoked",
            entityType: "api_key",
            entityId: revokedKey.id,
            details: {
              name: revokedKey.name,
              keyPrefix: revokedKey.keyPrefix,
            },
            ipAddress: auditCtx.ipAddress,
            userAgent: auditCtx.userAgent,
          }).catch((err) => console.error("[api-keys] audit log error:", err));
        }

        res.json({ apiKey: revokedKey });
      } catch (err: any) {
        console.error("[api-keys] revocation error:", err);
        sendError(res, 500, "INTERNAL_ERROR", err.message || "Failed to revoke API key.");
      }
    },
  );

  return router;
}
