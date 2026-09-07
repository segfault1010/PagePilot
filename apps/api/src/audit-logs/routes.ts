import { Router } from "express";
import type { Request, Response } from "express";
import {
  API_ERROR_CODES,
  auditLogQuerySchema,
  serializeTenantAuditLogsToCsv,
} from "@pagepilot/contracts";
import { requireOrgRole } from "../auth/middleware.js";
import { AuditLoggerService } from "./audit-logger-service.js";
import type { AuditLogsStore } from "./audit-logs-store.js";
import { SupabaseAuditLogsStore } from "./audit-logs-store.js";

export interface AuditLogsRouterOptions {
  getStore?: (req: Request) => AuditLogsStore;
  auditLogger?: AuditLoggerService;
}

export function createAuditLogsRouter(
  options: AuditLogsRouterOptions = {},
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

  // GET /api/workspace/audit-logs
  // Restricted strictly to owner and admin roles
  router.get(
    "/",
    requireOrgRole(["owner", "admin"]),
    async (req: Request, res: Response): Promise<void> => {
      const orgId = req.workspace!.organization.id;

      const parseResult = auditLogQuerySchema.safeParse(req.query);
      if (!parseResult.success) {
        sendError(
          res,
          400,
          API_ERROR_CODES.badRequest,
          parseResult.error.issues[0]?.message ?? "Invalid audit log query parameters.",
        );
        return;
      }

      const filter = parseResult.data;

      try {
        let service = options.auditLogger;
        if (!service) {
          const store =
            options.getStore?.(req) ?? new SupabaseAuditLogsStore();
          service = new AuditLoggerService(store);
        }

        const { logs, total } = await service.query(orgId, filter);

        const isCsvRequested =
          filter.format === "csv" ||
          req.headers.accept?.toLowerCase().includes("text/csv");

        if (isCsvRequested) {
          const csvData = serializeTenantAuditLogsToCsv(logs);
          res.setHeader("Content-Type", "text/csv; charset=utf-8");
          res.setHeader(
            "Content-Disposition",
            `attachment; filename="tenant-audit-logs-${orgId}-${Date.now()}.csv"`,
          );
          res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
          res.status(200).send(csvData);
          return;
        }

        res.status(200).json({
          logs,
          total,
          limit: filter.limit,
          offset: filter.offset,
        });
      } catch (err: any) {
        console.error("[audit-logs] query error:", err);
        sendError(
          res,
          500,
          API_ERROR_CODES.internalError,
          "Failed to retrieve tenant audit logs.",
        );
      }
    },
  );

  // Rejection of non-GET methods on audit-logs route
  router.all("/", (req: Request, res: Response) => {
    res.setHeader("Allow", "GET");
    sendError(
      res,
      405,
      API_ERROR_CODES.methodNotAllowed,
      `Method ${req.method} is not allowed on audit logs.`,
    );
  });

  return router;
}
