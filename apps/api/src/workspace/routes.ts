import { Router } from "express";
import type { Request, Response } from "express";
import {
  API_ERROR_CODES,
  deleteWorkspaceRequestSchema,
} from "@pagepilot/contracts";
import { requireOrgRole } from "../auth/middleware.js";
import { AuditLoggerService, extractAuditContext } from "../audit-logs/audit-logger-service.js";
import type { BillingProvider } from "../billing/stripe-provider.js";
import type { WorkspaceStore } from "./workspace-store.js";
import { SupabaseWorkspaceStore } from "./workspace-store.js";
import { WorkspaceDeletionManager } from "./workspace-deletion-manager.js";

export interface WorkspaceRouterOptions {
  getStore?: (req: Request) => WorkspaceStore;
  deletionManager?: WorkspaceDeletionManager;
  billingProvider?: BillingProvider;
  auditLogger?: AuditLoggerService;
}

export function createWorkspaceRouter(
  options: WorkspaceRouterOptions = {},
): Router {
  const router = Router();

  function sendError(
    res: Response,
    status: number,
    code: string,
    message: string,
  ) {
    res.status(status).json({
      error: {
        code,
        message,
        retryable: false,
      },
    });
  }

  function resolveStore(req: Request): WorkspaceStore {
    if (options.getStore) {
      return options.getStore(req);
    }
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    return new SupabaseWorkspaceStore(undefined, token);
  }

  function resolveDeletionManager(_req: Request, store: WorkspaceStore): WorkspaceDeletionManager {
    if (options.deletionManager) {
      return options.deletionManager;
    }
    return new WorkspaceDeletionManager(
      store,
      options.billingProvider,
      options.auditLogger,
    );
  }

  // GET /api/workspace/export
  // Restricted strictly to owner and admin roles
  router.get(
    "/export",
    requireOrgRole(["owner", "admin"]),
    async (req: Request, res: Response): Promise<void> => {
      const orgId = req.workspace!.organization.id;
      const orgSlug = req.workspace!.organization.slug;

      try {
        if (options.auditLogger) {
          const auditCtx = extractAuditContext(req);
          await options.auditLogger.log({
            organizationId: orgId,
            actorUserId: req.user?.id,
            actorRole: req.workspace?.membership.role,
            action: "workspace.exported",
            entityType: "workspace",
            entityId: orgId,
            details: { organizationSlug: orgSlug },
            ipAddress: auditCtx.ipAddress,
            userAgent: auditCtx.userAgent,
          });
        }

        const store = resolveStore(req);
        await store.streamExportToResponse(orgId, orgSlug, res);
      } catch (err: any) {
        console.error(`[workspace-export] error exporting workspace ${orgId}:`, err);
        if (!res.headersSent) {
          sendError(
            res,
            500,
            API_ERROR_CODES.internalError,
            `Failed to export workspace: ${err?.message || "Unknown error"}`,
          );
        }
      }
    },
  );

  // DELETE /api/workspace
  // Restricted strictly to organization owner
  router.delete(
    "/",
    requireOrgRole(["owner"]),
    async (req: Request, res: Response): Promise<void> => {
      const parseResult = deleteWorkspaceRequestSchema.safeParse(req.body);
      if (!parseResult.success) {
        sendError(
          res,
          400,
          API_ERROR_CODES.badRequest,
          parseResult.error.issues[0]?.message || "Invalid workspace deletion request.",
        );
        return;
      }

      const { confirmSlug, confirmationText } = parseResult.data;
      const orgId = req.workspace!.organization.id;
      const orgSlug = req.workspace!.organization.slug;
      const orgName = req.workspace!.organization.name;
      const actorUserId = req.user!.id; // Derived strictly from verified session JWT

      if (confirmSlug !== orgSlug) {
        sendError(
          res,
          400,
          API_ERROR_CODES.badRequest,
          `Confirmation slug mismatch. Expected '${orgSlug}', got '${confirmSlug}'.`,
        );
        return;
      }

      try {
        const store = resolveStore(req);
        const deletionManager = resolveDeletionManager(req, store);
        const auditCtx = extractAuditContext(req);

        // Fetch subscription details from store if present
        let stripeSubId: string | undefined;
        let stripeCustId: string | undefined;
        try {
          const exportData = await store.exportWorkspaceDataInMemory(orgId);
          const sub = exportData.tables.subscriptions?.[0];
          if (sub) {
            stripeSubId = sub.stripe_subscription_id;
            stripeCustId = sub.stripe_customer_id;
          }
        } catch {
          // Non-blocking lookup
        }

        const job = await deletionManager.requestDeletion({
          organizationId: orgId,
          organizationSlug: orgSlug,
          organizationName: orgName,
          actorUserId,
          actorEmail: req.user?.email,
          actorRole: "owner",
          confirmSlug,
          confirmationPhrase: confirmationText,
          stripeSubscriptionId: stripeSubId,
          stripeCustomerId: stripeCustId,
          ipAddress: auditCtx.ipAddress,
          userAgent: auditCtx.userAgent,
        });

        if (job.state === "failed") {
          sendError(
            res,
            500,
            API_ERROR_CODES.internalError,
            job.lastError || "Workspace deletion failed.",
          );
          return;
        }

        res.status(200).json({
          success: true,
          jobId: job.id,
          state: job.state,
          organizationSlug: orgSlug,
          message:
            job.state === "completed"
              ? "Workspace deleted successfully."
              : "Workspace deletion in progress.",
        });
      } catch (err: any) {
        console.error(`[workspace-delete] error deleting workspace ${orgId}:`, err);
        sendError(
          res,
          500,
          API_ERROR_CODES.internalError,
          err?.message || "Failed to process workspace deletion.",
        );
      }
    },
  );

  // GET /api/workspace/deletion-status
  // Restricted strictly to organization owner
  router.get(
    "/deletion-status",
    requireOrgRole(["owner"]),
    async (req: Request, res: Response): Promise<void> => {
      const orgId = req.workspace!.organization.id;
      try {
        const store = resolveStore(req);
        const job = await store.getDeletionJob(orgId);
        res.status(200).json({ job });
      } catch (err: any) {
        console.error(`[workspace-deletion-status] error checking status for ${orgId}:`, err);
        sendError(
          res,
          500,
          API_ERROR_CODES.internalError,
          err?.message || "Failed to check workspace deletion status.",
        );
      }
    },
  );

  return router;
}
