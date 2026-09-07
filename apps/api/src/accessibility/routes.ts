import { Router } from "express";
import type { Request, Response } from "express";
import {
  API_ERROR_CODES,
  ACCESSIBILITY_PROVENANCE_LABEL,
  type AuditAccessibilityResponse,
} from "@pagepilot/contracts";
import { requireOrgRole } from "../auth/middleware.js";
import type { AccessibilityStore } from "./accessibility-store.js";
import { SupabaseAccessibilityStore } from "./accessibility-store.js";
import type { ProjectsStore } from "../projects/projects-store.js";
import { SupabaseProjectsStore } from "../projects/projects-store.js";
import type { AuditPersistenceStore } from "../audits/audit-store.js";
import { SupabaseAuditPersistenceStore } from "../audits/audit-store.js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(val: string): boolean {
  return UUID_REGEX.test(val);
}

function getParam(req: Request, name: string): string {
  const val = req.params[name];
  if (typeof val === "string") return val;
  if (Array.isArray(val) && typeof val[0] === "string") return val[0];
  return "";
}

export interface AccessibilityRouterOptions {
  getStore?: (req: Request) => AccessibilityStore;
  getProjectsStore?: (req: Request) => ProjectsStore;
  getAuditStore?: (req: Request) => AuditPersistenceStore;
}

export function createAccessibilityRouter(
  options: AccessibilityRouterOptions = {}
): Router {
  const router = Router({ mergeParams: true });

  const getStore =
    options.getStore ??
    ((req: Request) => new SupabaseAccessibilityStore(undefined, req.authToken));

  const getProjectsStore =
    options.getProjectsStore ??
    ((req: Request) => new SupabaseProjectsStore(undefined, req.authToken));

  const getAuditStore =
    options.getAuditStore ??
    ((req: Request) =>
      new SupabaseAuditPersistenceStore(undefined, req.authToken));

  function sendError(
    res: Response,
    status: number,
    code: string,
    message: string
  ) {
    res.status(status).json({
      error: {
        code,
        message,
        retryable: false,
      },
    });
  }

  // Middleware: verify project, page, and audit run exist and belong to current tenant organization
  async function verifyPageScope(
    req: Request,
    res: Response,
    next: () => void
  ): Promise<void> {
    const projectId = getParam(req, "projectId");
    const pageId = getParam(req, "pageId");
    const auditRunId = getParam(req, "auditRunId");

    if (
      !projectId ||
      !isValidUuid(projectId) ||
      !pageId ||
      !isValidUuid(pageId) ||
      !auditRunId ||
      !isValidUuid(auditRunId)
    ) {
      sendError(res, 404, API_ERROR_CODES.notFound, "Resource not found.");
      return;
    }

    const orgId = req.workspace?.organization?.id;
    if (!orgId) {
      sendError(res, 401, API_ERROR_CODES.unauthenticated, "Workspace required.");
      return;
    }

    try {
      const pStore = getProjectsStore(req);
      const page = await pStore.getMonitoredPageById(orgId, projectId, pageId);
      if (!page) {
        sendError(res, 404, API_ERROR_CODES.notFound, "Monitored page not found.");
        return;
      }

      const aStore = getAuditStore(req);
      const persisted = await aStore.getAuditReportByRunId(orgId, projectId, pageId, auditRunId);
      if (!persisted) {
        sendError(res, 404, API_ERROR_CODES.notFound, "Audit report not found.");
        return;
      }

      const targetUrl =
        (persisted.report?.reportPayload as any)?.source?.finalUrl ||
        persisted.auditRun?.targetUrl ||
        page.canonicalUrl;

      (req as any).verifiedTargetUrl = targetUrl;
      (req as any).verifiedPage = page;
      next();
    } catch (err: any) {
      console.error("[accessibility] verify scope error:", err);
      sendError(res, 500, API_ERROR_CODES.internalError, "Internal error.");
    }
  }

  router.use(verifyPageScope);

  // GET /api/projects/:projectId/pages/:pageId/audits/:auditRunId/accessibility
  router.get(
    "/",
    requireOrgRole(["owner", "admin", "member", "viewer"]),
    async (req: Request, res: Response): Promise<void> => {
      const projectId = getParam(req, "projectId");
      const pageId = getParam(req, "pageId");
      const auditRunId = getParam(req, "auditRunId");
      const orgId = req.workspace!.organization.id;

      try {
        const store = getStore(req);
        const { mobile, desktop } = await store.getAccessibilityForRun({
          organizationId: orgId,
          projectId,
          pageId,
          auditRunId,
        });

        if (!mobile && !desktop) {
          sendError(
            res,
            404,
            API_ERROR_CODES.notFound,
            "No accessibility evaluation found for this audit run."
          );
          return;
        }

        const response: AuditAccessibilityResponse = {
          auditRunId,
          monitoredPageId: pageId,
          targetUrl: (req as any).verifiedTargetUrl || "https://example.com",
          mobile,
          desktop,
          provenance: ACCESSIBILITY_PROVENANCE_LABEL,
        };

        res.status(200).json(response);
      } catch (err: any) {
        console.error("[accessibility] get accessibility error:", err);
        sendError(
          res,
          500,
          API_ERROR_CODES.internalError,
          err?.message || "Failed to load accessibility evaluation."
        );
      }
    }
  );

  return router;
}
