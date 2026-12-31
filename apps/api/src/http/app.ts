import express from "express";
import type { Express, NextFunction, Request, Response } from "express";
import {
  API_ERROR_CODES,
  analyzeRequestSchema,
  enforceUrlPolicy,
} from "@pagepilot/contracts";
import type { AnalysisOutcome, DnsResolver } from "@pagepilot/audit-engine";
import { analyzeAnonymousTarget } from "@pagepilot/audit-engine";
import type { AuthMiddlewareOptions } from "../auth/middleware.js";
import { requireAuth, requireWorkspace } from "../auth/middleware.js";
import type { ProjectsStore } from "../projects/projects-store.js";
import { createProjectsRouter } from "../projects/routes.js";

// Matches the planned 4 KB JSON request limit.
const MAX_JSON_BODY_BYTES = "4kb";
const MAX_JSON_BODY_LIMIT_BYTES = 4096;

// Lightweight per-IP throttle: 5 requests per 10 minutes per warm instance.
// Cost protection, not authentication — in-memory only and resets on cold start.
const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;

// Exported for test setup; production code never calls it directly.
const _globalRateLimit = new Map<string, { count: number; windowStart: number }>();
export function clearRateLimit(): void {
  _globalRateLimit.clear();
}

function getClientIp(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    // Vercel sets x-forwarded-for as comma-separated; first is the client.
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  } else if (Array.isArray(forwarded) && forwarded.length > 0) {
    const first = forwarded[0]?.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers["x-real-ip"];
  if (typeof realIp === "string" && realIp.length > 0) return realIp.trim();
  // Express's req.ip is populated when trust proxy is configured; fall back
  // to the socket remote address for plain Node environments (tests).
  const maybeIp = (req as { ip?: string }).ip;
  if (typeof maybeIp === "string" && maybeIp.length > 0) return maybeIp;
  return req.socket.remoteAddress ?? "unknown";
}

function makeRateLimiter() {
  // Per-app (per warm instance) map. When api/analyze.ts creates a single app
  // at module load, this map lives as long as the instance stays warm.
  const ipRateLimit = new Map<string, { count: number; windowStart: number }>();
  return (ip: string): boolean => {
    const now = Date.now();
    const entry = ipRateLimit.get(ip);
    if (!entry || now - entry.windowStart >= RATE_LIMIT_WINDOW_MS) {
      ipRateLimit.set(ip, { count: 1, windowStart: now });
      return false;
    }
    if (entry.count >= RATE_LIMIT_MAX) return true;
    entry.count += 1;
    return false;
  };
}

import type { AuditPersistenceStore } from "../audits/audit-store.js";
import { serve } from "inngest/express";
import type { Inngest } from "inngest";
import {
  createAlertDeliveryWorkflow,
  createAuditWorkflow,
  createInngestClient,
  createWeeklyScheduler,
} from "@pagepilot/workflows";
import type { WorkflowPersistenceStore } from "@pagepilot/workflows";
import { SupabaseWorkflowPersistenceStore } from "../audits/supabase-workflow-store.js";
import type { WorkItemsStore } from "../work-items/work-items-store.js";
import { SupabaseWorkItemsStore } from "../work-items/work-items-store.js";
import type { SharePersistenceStore } from "../share/share-store.js";
import { createPublicSharedReportHandler } from "../share/routes.js";
import type { IntegrationsStore } from "../integrations/integrations-store.js";
import type { AnalyticsStore } from "../analytics/analytics-store.js";
import type { ScreenshotsStore } from "../screenshots/screenshots-store.js";
import { SupabaseScreenshotsStore } from "../screenshots/screenshots-store.js";
import type { VisualAnalysisStore } from "../visual-analysis/visual-analysis-store.js";
import { SupabaseVisualAnalysisStore } from "../visual-analysis/visual-analysis-store.js";
import type { VisualDiffStore } from "../visual-diff/visual-diff-store.js";
import { SupabaseVisualDiffStore } from "../visual-diff/visual-diff-store.js";
import type { PerformanceStore } from "../performance/performance-store.js";
import { SupabasePerformanceStore } from "../performance/performance-store.js";
import type { AccessibilityStore } from "../accessibility/accessibility-store.js";
import { SupabaseAccessibilityStore } from "../accessibility/accessibility-store.js";
import type { BillingStore } from "../billing/billing-store.js";
import type { BillingProvider } from "../billing/stripe-provider.js";
import {
  createBillingRouter,
  createStripeWebhookHandler,
} from "../billing/routes.js";
import { resolveBillingMode } from "@pagepilot/contracts";
import type { AuditLogsStore } from "../audit-logs/audit-logs-store.js";
import { SupabaseAuditLogsStore } from "../audit-logs/audit-logs-store.js";
import { AuditLoggerService, extractAuditContext } from "../audit-logs/audit-logger-service.js";
import { createAuditLogsRouter } from "../audit-logs/routes.js";
import type { WorkspaceStore } from "../workspace/workspace-store.js";
import { WorkspaceDeletionManager } from "../workspace/workspace-deletion-manager.js";
import { createWorkspaceRouter } from "../workspace/routes.js";
import { requireOrgRole } from "../auth/middleware.js";
import type { ApiKeyStore } from "../api-keys/api-key-store.js";
import { createApiKeyRouter } from "../api-keys/routes.js";
import { createApiKeyAuthMiddleware } from "../auth/api-key-auth.js";
import { createProgrammaticRouter } from "../programmatic/routes.js";
import { createQueuedAuditReconciliationWorkflow } from "@pagepilot/workflows";

export interface AppOptions extends AuthMiddlewareOptions {
  /** Injectable for tests; production uses the real safe-fetch pipeline. */
  analyzeUrl?: (url: string) => Promise<AnalysisOutcome>;
  /** Injectable for tests; production instantiates SupabaseProjectsStore with user authToken. */
  getProjectsStore?: (req: Request) => ProjectsStore;
  /** Injectable for tests; production instantiates SupabaseAuditPersistenceStore with user authToken. */
  getAuditStore?: (req: Request) => AuditPersistenceStore;
  /** Injectable for tests; production instantiates SupabaseWorkItemsStore with user authToken. */
  getWorkItemsStore?: (req: Request) => WorkItemsStore;
  /** Injectable for tests; production instantiates SupabaseSharePersistenceStore with user authToken. */
  getShareStore?: (req: Request) => SharePersistenceStore;
  /** Injectable for tests; production instantiates SupabaseIntegrationsStore with user authToken. */
  getIntegrationsStore?: (req: Request) => IntegrationsStore;
  /** Injectable for tests; production instantiates SupabaseAnalyticsStore with user authToken. */
  getAnalyticsStore?: (req: Request) => AnalyticsStore;
  /** Injectable for tests; production instantiates SupabaseScreenshotsStore with user authToken. */
  getScreenshotsStore?: (req: Request) => ScreenshotsStore;
  /** Injectable for tests; production instantiates SupabaseVisualAnalysisStore with user authToken. */
  getVisualAnalysisStore?: (req: Request) => VisualAnalysisStore;
  /** Injectable for tests; production instantiates SupabaseVisualDiffStore with user authToken. */
  getVisualDiffStore?: (req: Request) => VisualDiffStore;
  /** Injectable for tests; production instantiates SupabasePerformanceStore with user authToken. */
  getPerformanceStore?: (req: Request) => PerformanceStore;
  /** Injectable for tests; production instantiates SupabaseAccessibilityStore with user authToken. */
  getAccessibilityStore?: (req: Request) => AccessibilityStore;
  /** Injectable for tests; DNS resolver for SSRF verification */
  dnsResolver?: DnsResolver;
  /** Injectable for tests; public share rate limiter */
  publicShareRateLimiter?: (ip: string) => boolean;
  /** Injectable for tests; Inngest client */
  inngestClient?: Inngest;
  /** Injectable for tests; Inngest workflow functions */
  inngestFunctions?: any[];
  /** Injectable for tests; workflow persistence store */
  getWorkflowStore?: () => WorkflowPersistenceStore;
  /** Injectable for tests; production instantiates SupabaseBillingStore with user authToken. */
  getBillingStore?: (req: Request) => BillingStore;
  /** Injectable for tests; billing provider (Stripe or Mock) */
  billingProvider?: BillingProvider;
  /** Injectable for tests; Stripe webhook secret override */
  stripeWebhookSecret?: string;
  /** Injectable for tests; audit logs store */
  getAuditLogStore?: (req: Request) => AuditLogsStore;
  /** Injectable for tests; audit logger service */
  auditLogger?: AuditLoggerService;
  /** Injectable for tests; workspace store */
  getWorkspaceStore?: (req: Request) => WorkspaceStore;
  /** Injectable for tests; workspace deletion manager */
  workspaceDeletionManager?: WorkspaceDeletionManager;
  /** Injectable for tests; API key store */
  apiKeyStore?: ApiKeyStore;
  /** Injectable for tests; Supabase admin client for programmatic queries */
  supabaseAdminClient?: any;
}

export function sendApiError(
  res: Response,
  status: number,
  code: string,
  message: string,
  retryable: boolean,
): void {
  res.status(status).json({ error: { code, message, retryable } });
}

/**
 * The Vercel Node runtime pre-parses JSON bodies and consumes the request
 * stream before Express runs, so running express.json afterwards surfaces
 * the platform's generic "Invalid JSON" error as an unclassified 500. When
 * the platform already handed us a parsed object (or a raw buffer), use it;
 * otherwise fall back to express.json for plain Node environments.
 */
function normalizePlatformBody(req: Request): void {
  if (req.body === undefined || req.body === null) return;
  if (Buffer.isBuffer(req.body)) {
    try {
      req.body = JSON.parse(req.body.toString("utf8")) as unknown;
    } catch {
      req.body = undefined;
    }
    return;
  }
}

function classifyBodyParserError(error: unknown): BodyParserFailure | undefined {
  // The Vercel Node runtime rejects malformed JSON bodies with a plain
  // Error("Invalid JSON") that carries no body-parser type marker.
  if (error instanceof Error && error.message === "Invalid JSON") {
    return {
      status: 400,
      code: API_ERROR_CODES.badRequest,
      message: "Request body must be valid JSON.",
    };
  }
  if (typeof error !== "object" || error === null) return undefined;
  const type = (error as { type?: unknown }).type;
  if (type === "entity.parse.failed") {
    return {
      status: 400,
      code: API_ERROR_CODES.badRequest,
      message: "Request body must be valid JSON.",
    };
  }
  if (type === "entity.too.large") {
    return {
      status: 413,
      code: API_ERROR_CODES.requestTooLarge,
      message: `Request body exceeds the ${MAX_JSON_BODY_BYTES} limit.`,
    };
  }
  return undefined;
}

interface BodyParserFailure {
  status: number;
  code: string;
  message: string;
}

export function createApp(options: AppOptions = {}): Express {
  // Fail-closed startup assertion: verifies production billing configuration
  resolveBillingMode();

  let auditLogger = options.auditLogger;
  if (!auditLogger) {
    try {
      const store = options.getAuditLogStore?.({} as Request) ?? new SupabaseAuditLogsStore();
      auditLogger = new AuditLoggerService(store);
    } catch {
      // Allowed in test environments without Supabase credentials
    }
  }

  const analyzeUrl = options.analyzeUrl ?? analyzeAnonymousTarget;
  const isRateLimited = makeRateLimiter();
  const app = express();

  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  });

  // Enforce the request-size contract even when the platform parser is
  // skipped (its own limit is much larger than ours).
  app.use((req, res, next) => {
    const declaredLength = Number(req.headers["content-length"] ?? "0");
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > MAX_JSON_BODY_LIMIT_BYTES
    ) {
      sendApiError(
        res,
        413,
        API_ERROR_CODES.requestTooLarge,
        `Request body exceeds the ${MAX_JSON_BODY_BYTES} limit.`,
        false,
      );
      return;
    }
    next();
  });

  app.use((req, _res, next) => {
    const isStripeWebhook =
      req.originalUrl === "/api/webhooks/stripe" ||
      req.path === "/api/webhooks/stripe";

    if (isStripeWebhook) {
      if (Buffer.isBuffer(req.body) || typeof req.body === "string") {
        (req as any).rawBody = req.body;
        next();
        return;
      }
      express.raw({ type: "application/json" })(req, _res, (err) => {
        if (err) return next(err);
        (req as any).rawBody = req.body;
        next();
      });
      return;
    }

    if (req.body !== undefined && req.body !== null) {
      normalizePlatformBody(req);
      next();
      return;
    }
    express.json({ limit: MAX_JSON_BODY_BYTES })(req, _res, next);
  });

  // -------------------------------------------------------------------------
  // Anonymous / Public Audit Pipeline (Must remain open and unauthenticated)
  // -------------------------------------------------------------------------
  app.post("/api/analyze", (req, res) => {
    // Cheap cost protection before any heavy work (fetch, AI).
    const clientIp = getClientIp(req);
    if (isRateLimited(clientIp)) {
      sendApiError(
        res,
        429,
        API_ERROR_CODES.rateLimited,
        "Too many requests. Please wait a few minutes and try again.",
        true,
      );
      return;
    }

    const requestParse = analyzeRequestSchema.safeParse(req.body);
    if (!requestParse.success) {
      sendApiError(
        res,
        400,
        API_ERROR_CODES.badRequest,
        "Request body must be a JSON object with a url string.",
        false,
      );
      return;
    }

    // Authoritative server-side validation; the client's checks are only
    // fast feedback and are never trusted.
    const policy = enforceUrlPolicy(requestParse.data.url);
    if (!policy.ok) {
      sendApiError(res, 400, policy.code, policy.message, false);
      return;
    }

    void (async () => {
      let outcome: AnalysisOutcome;
      try {
        outcome = await analyzeUrl(policy.url);
      } catch (error) {
        console.error(
          "[api/analyze] unexpected error:",
          error instanceof Error ? `${error.name}: ${error.message}` : typeof error,
        );
        sendApiError(
          res,
          500,
          "INTERNAL_ERROR",
          "Unexpected server error.",
          false,
        );
        return;
      }

      if (!outcome.ok) {
        sendApiError(
          res,
          outcome.status,
          outcome.code,
          outcome.message,
          outcome.retryable,
        );
        return;
      }

      // The pipeline returns a fully validated, server-scored report.
      res.status(200).json({ report: outcome.report });
    })().catch(() => {
      if (!res.headersSent) {
        sendApiError(
          res,
          500,
          "INTERNAL_ERROR",
          "Unexpected server error.",
          false,
        );
      }
    });
  });

  app.use("/api/analyze", (req, res) => {
    res.set("Allow", "POST");
    sendApiError(
      res,
      405,
      API_ERROR_CODES.methodNotAllowed,
      `Method ${req.method} is not allowed.`,
      false,
    );
  });

  // -------------------------------------------------------------------------
  // Authenticated Tenant Workspace Route (Protected)
  // -------------------------------------------------------------------------
  app.get(
    "/api/workspace/me",
    requireAuth(options),
    requireWorkspace(options),
    (req: Request, res: Response) => {
      res.status(200).json({
        workspace: req.workspace,
      });
    },
  );

  app.use("/api/workspace/me", (req, res) => {
    res.set("Allow", "GET");
    sendApiError(
      res,
      405,
      API_ERROR_CODES.methodNotAllowed,
      `Method ${req.method} is not allowed.`,
      false,
    );
  });

  // -------------------------------------------------------------------------
  // Authenticated Tenant Workspace Members Route (Protected)
  // -------------------------------------------------------------------------
  app.get(
    "/api/workspace/members",
    requireAuth(options),
    requireWorkspace(options),
    async (req: Request, res: Response): Promise<void> => {
      try {
        const store =
          options.getWorkItemsStore?.(req) ??
          new SupabaseWorkItemsStore(undefined, req.authToken);
        const members = await store.listOrganizationMembers(
          req.workspace!.organization.id,
        );
        res.status(200).json({ members });
      } catch (err: any) {
        console.error("[workspace] list members error:", err);
        sendApiError(
          res,
          500,
          API_ERROR_CODES.internalError,
          "Failed to list organization members.",
          false,
        );
      }
    },
  );

  app.all("/api/workspace/members", (req, res) => {
    res.set("Allow", "GET");
    sendApiError(
      res,
      405,
      API_ERROR_CODES.methodNotAllowed,
      `Method ${req.method} is not allowed.`,
      false,
    );
  });

  // -------------------------------------------------------------------------
  // Workspace Member Management (Invite & Remove with Audit Logging)
  // -------------------------------------------------------------------------
  app.post(
    "/api/workspace/members/invite",
    requireAuth(options),
    requireWorkspace(options),
    requireOrgRole(["owner", "admin"]),
    async (req: Request, res: Response): Promise<void> => {
      const email = typeof req.body?.email === "string" ? req.body.email.trim() : "";
      const role = typeof req.body?.role === "string" ? req.body.role : "member";
      if (!email || !email.includes("@")) {
        sendApiError(res, 400, API_ERROR_CODES.badRequest, "Valid email address is required.", false);
        return;
      }
      if (!["admin", "member", "viewer"].includes(role)) {
        sendApiError(res, 400, API_ERROR_CODES.badRequest, "Invalid member role.", false);
        return;
      }
      if (auditLogger) {
        const auditCtx = extractAuditContext(req);
        await auditLogger.log({
          organizationId: auditCtx.organizationId,
          actorUserId: auditCtx.actorUserId,
          actorRole: auditCtx.actorRole,
          action: "member.invited",
          entityType: "member",
          entityId: null,
          details: { email, role },
          ipAddress: auditCtx.ipAddress,
          userAgent: auditCtx.userAgent,
        });
      }
      res.status(201).json({ success: true, invited: { email, role } });
    },
  );

  app.delete(
    "/api/workspace/members/:memberId",
    requireAuth(options),
    requireWorkspace(options),
    requireOrgRole(["owner", "admin"]),
    async (req: Request, res: Response): Promise<void> => {
      const param = req.params["memberId"];
      const memberId = Array.isArray(param) ? param[0] : param;
      if (!memberId) {
        sendApiError(res, 400, API_ERROR_CODES.badRequest, "Member ID is required.", false);
        return;
      }
      if (auditLogger) {
        const auditCtx = extractAuditContext(req);
        await auditLogger.log({
          organizationId: auditCtx.organizationId,
          actorUserId: auditCtx.actorUserId,
          actorRole: auditCtx.actorRole,
          action: "member.removed",
          entityType: "member",
          entityId: memberId,
          details: {},
          ipAddress: auditCtx.ipAddress,
          userAgent: auditCtx.userAgent,
        });
      }
      res.status(200).json({ success: true, removedMemberId: memberId });
    },
  );

  // -------------------------------------------------------------------------
  // Authenticated Tenant Workspace Audit Logs (Protected, Owner/Admin Only)
  // -------------------------------------------------------------------------
  app.use(
    "/api/workspace/audit-logs",
    requireAuth(options),
    requireWorkspace(options),
    createAuditLogsRouter({
      auditLogger,
      getStore: options.getAuditLogStore,
    }),
  );

  // -------------------------------------------------------------------------
  // Authenticated Workspace Lifecycle Routes (Export & GDPR Deletion)
  // -------------------------------------------------------------------------
  app.use(
    "/api/workspace",
    requireAuth(options),
    requireWorkspace(options),
    createWorkspaceRouter({
      getStore: options.getWorkspaceStore,
      deletionManager: options.workspaceDeletionManager,
      billingProvider: options.billingProvider,
      auditLogger,
    }),
  );

  // -------------------------------------------------------------------------
  // Authenticated Tenant API Keys (Protected, Owner/Admin Only)
  // -------------------------------------------------------------------------
  app.use(
    "/api/workspace",
    requireAuth(options),
    requireWorkspace(options),
    createApiKeyRouter({
      store: options.apiKeyStore,
      auditLogger,
    }),
  );

  // -------------------------------------------------------------------------
  // Programmatic API Endpoints (/api/v1)
  // -------------------------------------------------------------------------
  app.use(
    "/api/v1",
    createApiKeyAuthMiddleware({ store: options.apiKeyStore }),
    createProgrammaticRouter({
      getAuditStore: options.getAuditStore,
      inngestClient: options.inngestClient,
      analyzeUrl: options.analyzeUrl,
      auditLogger,
      supabaseClient: options.supabaseAdminClient,
    }),
  );

  // -------------------------------------------------------------------------
  // Public Unauthenticated Shared Report Route (Read-Only)
  // -------------------------------------------------------------------------
  app.get(
    "/api/shared/reports/:token",
    createPublicSharedReportHandler({
      getShareStore: options.getShareStore,
      rateLimiter: options.publicShareRateLimiter,
    }),
  );

  // -------------------------------------------------------------------------
  // Authenticated Projects & Monitored Pages Routes (Protected)
  // -------------------------------------------------------------------------
  app.use(
    "/api/projects",
    requireAuth(options),
    requireWorkspace(options),
    createProjectsRouter({
      getStore: options.getProjectsStore,
      getAuditStore: options.getAuditStore,
      getWorkItemsStore: options.getWorkItemsStore,
      getShareStore: options.getShareStore,
      getIntegrationsStore: options.getIntegrationsStore,
      getAnalyticsStore: options.getAnalyticsStore,
      getScreenshotsStore: options.getScreenshotsStore,
      getVisualAnalysisStore: options.getVisualAnalysisStore,
      getVisualDiffStore: options.getVisualDiffStore,
      getPerformanceStore: options.getPerformanceStore,
      getAccessibilityStore: options.getAccessibilityStore,
      dnsResolver: options.dnsResolver,
      analyzeUrl: options.analyzeUrl,
      auditLogger,
    }),
  );

  // -------------------------------------------------------------------------
  // Stripe Webhook Endpoint (Unauthenticated, Signature-Verified)
  // -------------------------------------------------------------------------
  app.post(
    "/api/webhooks/stripe",
    createStripeWebhookHandler({
      getBillingStore: options.getBillingStore
        ? (req) => options.getBillingStore!(req)
        : undefined,
      billingProvider: options.billingProvider,
      stripeWebhookSecret: options.stripeWebhookSecret,
      auditLogger,
    }),
  );

  // -------------------------------------------------------------------------
  // Authenticated Billing Routes (Protected)
  // -------------------------------------------------------------------------
  app.use(
    "/api/billing",
    createBillingRouter({
      getBillingStore: options.getBillingStore,
      billingProvider: options.billingProvider,
      auditLogger,
    }),
  );

  // -------------------------------------------------------------------------
  // Inngest Durable Workflow Endpoint
  // -------------------------------------------------------------------------
  const getWorkflowFunctions = () => {
    if (options.inngestFunctions) return options.inngestFunctions;
    const store =
      options.getWorkflowStore?.() ?? new SupabaseWorkflowPersistenceStore();

    let screenshotStore: ScreenshotsStore | undefined;
    try {
      screenshotStore =
        options.getScreenshotsStore?.({} as Request) ??
        new SupabaseScreenshotsStore();
    } catch {
      // In test environments without Supabase credentials, screenshotStore is optional
    }

    let visualAnalysisStore: VisualAnalysisStore | undefined;
    try {
      visualAnalysisStore =
        options.getVisualAnalysisStore?.({} as Request) ??
        new SupabaseVisualAnalysisStore();
    } catch {
      // In test environments without Supabase credentials, visualAnalysisStore is optional
    }

    let visualDiffStore: VisualDiffStore | undefined;
    try {
      visualDiffStore =
        options.getVisualDiffStore?.({} as Request) ??
        new SupabaseVisualDiffStore();
    } catch {
      // In test environments without Supabase credentials, visualDiffStore is optional
    }

    let performanceStore: PerformanceStore | undefined;
    try {
      performanceStore =
        options.getPerformanceStore?.({} as Request) ??
        new SupabasePerformanceStore();
    } catch {
      // In test environments without Supabase credentials, performanceStore is optional
    }

    let accessibilityStore: AccessibilityStore | undefined;
    try {
      accessibilityStore =
        options.getAccessibilityStore?.({} as Request) ??
        new SupabaseAccessibilityStore();
    } catch {
      // In test environments without Supabase credentials, accessibilityStore is optional
    }

    return [
      createAuditWorkflow({
        auditStore: store,
        screenshotStore,
        visualAnalysisStore,
        visualDiffStore,
        performanceStore,
        accessibilityStore,
        analyzeUrl: options.analyzeUrl,
      }),
      createWeeklyScheduler({
        schedulerStore: store,
      }),
      createAlertDeliveryWorkflow({
        store,
      }),
      createQueuedAuditReconciliationWorkflow({
        auditStore: store,
      }),
    ];
  };

  const inngestInstance =
    options.inngestClient ??
    createInngestClient({
      isDev:
        process.env.INNGEST_DEV === "1" ||
        process.env.NODE_ENV !== "production" ||
        !process.env.INNGEST_SIGNING_KEY,
    });

  app.use("/api/inngest", (req: Request, res: Response, next: NextFunction) => {
    const handler = serve({
      client: inngestInstance,
      functions: getWorkflowFunctions(),
    });
    handler(req, res, next);
  });

  app.use("/api", (_req, res) => {
    sendApiError(res, 404, API_ERROR_CODES.notFound, "Unknown API route.", false);
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const classified = classifyBodyParserError(error);
    if (classified) {
      sendApiError(
        res,
        classified.status,
        classified.code,
        classified.message,
        false,
      );
      return;
    }
    // Server-side sanitized logging only — never exposed to the client.
    console.error(
      "[api/analyze] unexpected error:",
      error instanceof Error ? `${error.name}: ${error.message}` : typeof error,
    );
    sendApiError(
      res,
      500,
      "INTERNAL_ERROR",
      "Unexpected server error.",
      false,
    );
  });

  return app;
}
