import { Router } from "express";
import type { Request, Response } from "express";
import crypto from "node:crypto";
import {
  enforceUrlPolicy,
  AUDIT_REQUESTED_EVENT,
  programmaticAuditRequestSchema,
  programmaticAuditListQuerySchema,
} from "@pagepilot/contracts";
import type { AnalysisOutcome } from "@pagepilot/audit-engine";
import { analyzeTarget } from "@pagepilot/audit-engine";
import { inngestClient as defaultInngestClient } from "@pagepilot/workflows";
import { createPrivilegedSupabaseClient, getServerAuthConfig } from "../auth/supabase-server.js";
import { requireApiKeyScope } from "../auth/api-key-auth.js";
import { SupabaseAuditPersistenceStore } from "../audits/audit-store.js";
import type { AuditPersistenceStore } from "../audits/audit-store.js";
import { AuditLoggerService, extractAuditContext } from "../audit-logs/audit-logger-service.js";

export interface ProgrammaticRouterOptions {
  getAuditStore?: (req: Request) => AuditPersistenceStore;
  inngestClient?: any;
  analyzeUrl?: (url: string, options?: any) => Promise<AnalysisOutcome>;
  auditLogger?: AuditLoggerService;
  supabaseClient?: any;
}

export function createProgrammaticRouter(options: ProgrammaticRouterOptions = {}): Router {
  const router = Router();
  const inngest = options.inngestClient ?? defaultInngestClient;
  const getAdminClient = () => {
    if (options.supabaseClient) return options.supabaseClient;
    const privileged = createPrivilegedSupabaseClient(getServerAuthConfig());
    if (!privileged) throw new Error("Failed to create privileged Supabase client.");
    return privileged;
  };
  const getAuditStore =
    options.getAuditStore ??
    ((_req: Request) => new SupabaseAuditPersistenceStore(getAdminClient()));

  function sendError(res: Response, status: number, code: string, message: string) {
    res.status(status).json({
      error: {
        code,
        message,
        retryable: false,
      },
    });
  }

  function mapAuditRun(row: any) {
    return {
      id: row.id,
      organizationId: row.organization_id,
      projectId: row.project_id,
      monitoredPageId: row.monitored_page_id,
      targetUrl: row.target_url,
      invocationType: row.invocation_type,
      executionMode: row.execution_mode,
      status: row.status,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      failedAt: row.failed_at,
      errorCode: row.error_code,
      errorMessage: row.error_message,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  // 1. POST /api/v1/audits
  router.post("/audits", requireApiKeyScope("audits:trigger"), async (req: Request, res: Response): Promise<void> => {
    const idempotencyKey = req.headers["idempotency-key"];
    if (!idempotencyKey || typeof idempotencyKey !== "string" || !idempotencyKey.trim()) {
      sendError(res, 400, "BAD_REQUEST", "Idempotency-Key header is required for programmatic audit execution.");
      return;
    }

    const parseResult = programmaticAuditRequestSchema.safeParse(req.body || {});
    if (!parseResult.success) {
      sendError(res, 400, "BAD_REQUEST", parseResult.error.issues[0]?.message || "Invalid audit request body.");
      return;
    }

    const { url, projectId: explicitProjectId } = parseResult.data;

    const policy = enforceUrlPolicy(url);
    if (!policy.ok) {
      sendError(res, 400, "BAD_REQUEST", policy.message || "Invalid URL policy.");
      return;
    }
    const canonicalUrl = policy.url;

    const orgId = req.apiKey!.organizationId;
    const client = getAdminClient();

    // Resolve target project
    let projectId: string;
    if (explicitProjectId) {
      const { data: proj, error: projErr } = await client
        .from("projects")
        .select("id")
        .eq("id", explicitProjectId)
        .eq("organization_id", orgId)
        .maybeSingle();

      if (projErr || !proj) {
        sendError(res, 404, "NOT_FOUND", "Specified project not found.");
        return;
      }
      projectId = proj.id;
    } else {
      const { data: defaultProj, error: defErr } = await client
        .from("projects")
        .select("id")
        .eq("organization_id", orgId)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();

      if (defErr) {
        sendError(res, 500, "INTERNAL_ERROR", "Failed to resolve default project.");
        return;
      }

      if (!defaultProj) {
        // Create default project
        const { data: newProj, error: createErr } = await client
          .from("projects")
          .insert({
            organization_id: orgId,
            name: "Default Project",
          })
          .select("id")
          .single();

        if (createErr || !newProj) {
          sendError(res, 500, "INTERNAL_ERROR", "Failed to create default project.");
          return;
        }
        projectId = newProj.id;

        if (options.auditLogger) {
          const auditCtx = extractAuditContext(req);
          void options.auditLogger
            .log({
              organizationId: orgId,
              actorUserId: null,
              actorRole: "system",
              action: "project.created",
              entityType: "project",
              entityId: newProj.id,
              details: {
                authMethod: "api_key",
                apiKeyId: req.apiKey!.id,
                name: "Default Project",
              },
              ipAddress: auditCtx.ipAddress,
              userAgent: auditCtx.userAgent,
            })
            .catch((e) => console.error("[programmatic] audit log error:", e));
        }
      } else {
        projectId = defaultProj.id;
      }
    }

    // Deterministic request fingerprint
    const requestFingerprint = crypto
      .createHash("sha256")
      .update(JSON.stringify({ canonicalUrl, projectId }))
      .digest("hex");

    const isSync = req.query.sync === "true" || req.headers["prefer"] === "wait=25";
    const executionMode = isSync ? "sync" : "async";

    // Call atomic stored procedure
    const { data: rpcResult, error: rpcError } = await client.rpc(
      "claim_and_create_programmatic_audit_atomic",
      {
        p_org_id: orgId,
        p_project_id: projectId,
        p_canonical_url: canonicalUrl,
        p_idempotency_key: idempotencyKey.trim(),
        p_request_fingerprint: requestFingerprint,
        p_execution_mode: executionMode,
        p_model_version: "gemini-2.5-flash",
        p_check_version: "2026-08-27",
        p_prompt_version: "2026-08-27",
        p_scoring_version: "2026-08-27",
      },
    );

    if (rpcError) {
      if (
        rpcError.code === "P0409" ||
        rpcError.message?.includes("IDEMPOTENCY_KEY_REUSE_WITH_DIFFERENT_PARAMS")
      ) {
        sendError(
          res,
          409,
          "IDEMPOTENCY_KEY_REUSE_WITH_DIFFERENT_PARAMS",
          "Idempotency key has already been used with different request parameters.",
        );
        return;
      }

      if (
        rpcError.code === "P0402" ||
        rpcError.message?.includes("PLAN_AUDIT_QUOTA_EXCEEDED")
      ) {
        sendError(
          res,
          402,
          "PLAN_AUDIT_QUOTA_EXCEEDED",
          "Monthly audit run quota exceeded for your plan.",
        );
        return;
      }

      if (rpcError.message?.includes("SUBSCRIPTION_PAST_DUE")) {
        sendError(res, 402, "SUBSCRIPTION_PAST_DUE", "Subscription is past due.");
        return;
      }

      if (
        rpcError.code === "P0404" ||
        rpcError.message?.includes("PROJECT_NOT_FOUND")
      ) {
        sendError(res, 404, "NOT_FOUND", "Project not found.");
        return;
      }

      console.error("[programmatic] RPC error:", rpcError);
      sendError(res, 500, "INTERNAL_ERROR", "Failed to process audit request.");
      return;
    }

    const { is_existing: isExisting, run, monitored_page_id: pageId } = rpcResult;
    const mappedRun = mapAuditRun(run);
    const statusUrl = `/api/v1/audits/${run.id}`;

    // Replay handling
    if (isExisting) {
      if (run.status === "completed") {
        const { data: rep } = await client
          .from("audit_reports")
          .select("report_payload")
          .eq("audit_run_id", run.id)
          .maybeSingle();

        res.status(200).json({
          auditRun: mappedRun,
          report: rep?.report_payload || null,
          isIdempotentReplay: true,
          statusUrl,
        });
        return;
      }

      if (run.status === "running" || run.status === "queued") {
        res.status(202).json({
          auditRun: mappedRun,
          isIdempotentReplay: true,
          statusUrl,
        });
        return;
      }

      // Failed
      res.status(200).json({
        auditRun: mappedRun,
        isIdempotentReplay: true,
        statusUrl,
      });
      return;
    }

    // New execution branch
    if (executionMode === "async") {
      // Dispatch Inngest workflow
      try {
        await inngest.send({
          name: AUDIT_REQUESTED_EVENT,
          data: {
            auditRunId: run.id,
            organizationId: orgId,
            projectId,
            monitoredPageId: pageId,
          },
        });
      } catch (err) {
        console.error("[programmatic] inngest dispatch failed:", err);
        // A worker may already have claimed the event despite a lost response.
        // Only fail a still-queued run. Its reservation settles in Postgres.
        const now = new Date().toISOString();
        const { data: failed, error: failureError } = await client
          .from("audit_runs")
          .update({
            status: "failed", failed_at: now, updated_at: now,
            error_code: "DISPATCH_FAILED", error_message: "Audit dispatch failed.",
          })
          .eq("status", "queued")
          .eq("id", run.id)
          .select("id")
          .maybeSingle();
        if (failureError || failed) {
          sendError(res, 503, "DISPATCH_FAILED", "Could not dispatch the audit.");
          return;
        }
      }

      res.setHeader("Location", statusUrl);
      res.status(202).json({
        auditRun: mappedRun,
        isIdempotentReplay: false,
        statusUrl,
      });
      return;
    }

    // Synchronous execution branch
    // 1. Atomically transition queued -> running before analyzeTarget
    const now = new Date().toISOString();
    await client
      .from("audit_runs")
      .update({
        status: "running",
        started_at: now,
        updated_at: now,
      })
      .eq("id", run.id)
      .eq("status", "queued");

    const abortController = new AbortController();
    const timeoutHandle = setTimeout(() => abortController.abort(), 25000);

    try {
      const analyzeFn = options.analyzeUrl ?? analyzeTarget;
      const outcome = await analyzeFn(canonicalUrl);
      clearTimeout(timeoutHandle);

      if (!outcome.ok) {
        const failedAt = new Date().toISOString();
        await client
          .from("audit_runs")
          .update({
            status: "failed",
            error_code: outcome.code || "ANALYSIS_FAILED",
            error_message: outcome.message || "Target analysis failed.",
            failed_at: failedAt,
            updated_at: failedAt,
          })
          .eq("id", run.id);

        res.status(outcome.status || 500).json({
          auditRun: {
            ...mappedRun,
            status: "failed",
            errorCode: outcome.code || "ANALYSIS_FAILED",
            errorMessage: outcome.message || "Target analysis failed.",
            failedAt,
          },
          isIdempotentReplay: false,
          statusUrl,
        });
        return;
      }

      // Persist completed report via audit store helper (which calls persist_completed_audit_report)
      const auditStore = getAuditStore(req);
      await auditStore.persistCompletedAudit(
        orgId,
        projectId,
        pageId,
        run.id,
        canonicalUrl,
        outcome.report,
      );

      const completedAt = new Date().toISOString();
      res.setHeader("Location", statusUrl);
      res.status(201).json({
        auditRun: {
          ...mappedRun,
          status: "completed",
          completedAt,
        },
        report: outcome.report,
        isIdempotentReplay: false,
        statusUrl,
      });
    } catch (err: any) {
      clearTimeout(timeoutHandle);
      const isTimeout = abortController.signal.aborted || err.name === "AbortError";
      const errorCode = isTimeout ? "TIMEOUT" : "INTERNAL_ERROR";
      const errorMessage = isTimeout
        ? "Synchronous audit execution timed out."
        : err.message || "Internal error during synchronous execution.";
      const failedAt = new Date().toISOString();

      await client
        .from("audit_runs")
        .update({
          status: "failed",
          error_code: errorCode,
          error_message: errorMessage,
          failed_at: failedAt,
          updated_at: failedAt,
        })
        .eq("id", run.id);

      res.status(isTimeout ? 504 : 500).json({
        auditRun: {
          ...mappedRun,
          status: "failed",
          errorCode,
          errorMessage,
          failedAt,
        },
        isIdempotentReplay: false,
        statusUrl,
      });
    }
  });

  // 2. GET /api/v1/audits/:auditRunId (Strictly Observational)
  router.get(
    "/audits/:auditRunId",
    requireApiKeyScope("audits:read"),
    async (req: Request, res: Response): Promise<void> => {
      const { auditRunId } = req.params;
      const orgId = req.apiKey!.organizationId;
      const client = getAdminClient();

      const { data: run, error: runError } = await client
        .from("audit_runs")
        .select("*")
        .eq("id", auditRunId)
        .eq("organization_id", orgId)
        .maybeSingle();

      if (runError || !run) {
        sendError(res, 404, "NOT_FOUND", "Audit run not found.");
        return;
      }

      let report: any = null;
      if (run.status === "completed") {
        const { data: rep } = await client
          .from("audit_reports")
          .select("report_payload")
          .eq("audit_run_id", run.id)
          .maybeSingle();

        report = rep?.report_payload || null;
      }

      res.json({
        auditRun: mapAuditRun(run),
        report: run.status === "completed" ? report : undefined,
      });
    },
  );

  // 3. GET /api/v1/audits (Paginated List, Observational)
  router.get(
    "/audits",
    requireApiKeyScope("audits:read"),
    async (req: Request, res: Response): Promise<void> => {
      const queryParsed = programmaticAuditListQuerySchema.safeParse(req.query);
      if (!queryParsed.success) {
        sendError(res, 400, "BAD_REQUEST", queryParsed.error.issues[0]?.message || "Invalid query parameters.");
        return;
      }

      const { projectId, pageId, status, limit, offset } = queryParsed.data;
      const orgId = req.apiKey!.organizationId;
      const client = getAdminClient();

      // Verify project ownership if specified
      if (projectId) {
        const { data: proj } = await client
          .from("projects")
          .select("id")
          .eq("id", projectId)
          .eq("organization_id", orgId)
          .maybeSingle();

        if (!proj) {
          sendError(res, 404, "NOT_FOUND", "Project not found.");
          return;
        }
      }

      // Verify page ownership if specified
      if (pageId) {
        const { data: page } = await client
          .from("monitored_pages")
          .select("id")
          .eq("id", pageId)
          .eq("organization_id", orgId)
          .maybeSingle();

        if (!page) {
          sendError(res, 404, "NOT_FOUND", "Monitored page not found.");
          return;
        }
      }

      let query = client
        .from("audit_runs")
        .select(
          "id, monitored_page_id, project_id, target_url, status, invocation_type, execution_mode, started_at, completed_at, failed_at, error_code, error_message, created_at",
          { count: "exact" },
        )
        .eq("organization_id", orgId)
        .order("created_at", { ascending: false })
        .range(offset, offset + limit - 1);

      if (projectId) query = query.eq("project_id", projectId);
      if (pageId) query = query.eq("monitored_page_id", pageId);
      if (status) query = query.eq("status", status);

      const { data, count, error } = await query;
      if (error) {
        sendError(res, 500, "INTERNAL_ERROR", "Failed to list audits.");
        return;
      }

      const audits = (data || []).map((row: any) => ({
        id: row.id,
        monitoredPageId: row.monitored_page_id,
        projectId: row.project_id,
        targetUrl: row.target_url,
        status: row.status,
        invocationType: row.invocation_type,
        executionMode: row.execution_mode,
        startedAt: row.started_at,
        completedAt: row.completed_at,
        failedAt: row.failed_at,
        errorCode: row.error_code,
        errorMessage: row.error_message,
        createdAt: row.created_at,
      }));

      res.json({
        audits,
        total: count ?? audits.length,
        limit,
        offset,
      });
    },
  );

  // 4. GET /api/v1/projects
  router.get(
    "/projects",
    requireApiKeyScope("projects:read"),
    async (req: Request, res: Response): Promise<void> => {
      const orgId = req.apiKey!.organizationId;
      const client = getAdminClient();

      const { data: projs, error: pErr } = await client
        .from("projects")
        .select("id, name, slug, created_at, updated_at")
        .eq("organization_id", orgId)
        .order("created_at", { ascending: false });

      if (pErr) {
        sendError(res, 500, "INTERNAL_ERROR", "Failed to list projects.");
        return;
      }

      const projectIds = (projs || []).map((p: any) => p.id);
      let pagesByProject: Record<string, any[]> = {};

      if (projectIds.length > 0) {
        const { data: pages, error: pgErr } = await client
          .from("monitored_pages")
          .select("id, project_id, canonical_url, status, latest_overall_score, created_at")
          .in("project_id", projectIds)
          .neq("status", "archived")
          .order("created_at", { ascending: false });

        if (!pgErr && pages) {
          pages.forEach((page: any) => {
            if (!pagesByProject[page.project_id]) pagesByProject[page.project_id] = [];
            pagesByProject[page.project_id].push({
              id: page.id,
              canonicalUrl: page.canonical_url,
              status: page.status,
              latestOverallScore: page.latest_overall_score,
              createdAt: page.created_at,
            });
          });
        }
      }

      const projects = (projs || []).map((p: any) => ({
        id: p.id,
        name: p.name,
        slug: p.slug,
        createdAt: p.created_at,
        updatedAt: p.updated_at,
        pages: pagesByProject[p.id] || [],
      }));

      res.json({ projects });
    },
  );

  return router;
}
