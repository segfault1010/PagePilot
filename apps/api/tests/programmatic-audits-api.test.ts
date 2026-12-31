import crypto from "node:crypto";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import express from "express";
import { AUDIT_REQUESTED_EVENT } from "@pagepilot/contracts";
import { createApiKeyAuthMiddleware } from "../src/auth/api-key-auth.js";
import { createProgrammaticRouter } from "../src/programmatic/routes.js";
import { hashApiKey } from "../src/api-keys/crypto.js";

function makeMinimalAuditReport(url: string): any {
  return {
    id: crypto.randomUUID(),
    auditRunId: crypto.randomUUID(),
    schemaVersion: "2026-08-27",
    targetUrl: url,
    finalUrl: url,
    auditTiming: {
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      durationMs: 1500,
    },
    scores: {
      overall: 88,
      design: 85,
      clarity: 90,
      trust: 90,
      readability: 85,
      performance: 90,
    },
    scoringConfidence: "blended",
    modelMetadata: {
      modelVersion: "gemini-2.5-flash",
      checkVersion: "2026-08-27",
      promptVersion: "2026-08-27",
      scoringVersion: "2026-08-27",
    },
    findings: [],
    recommendations: [],
  };
}

describe("Programmatic API Endpoints (/api/v1)", () => {
  const orgId = "11111111-1111-4111-8111-111111111111";
  const projId = "22222222-2222-4222-8222-222222222222";
  const pageId = "33333333-3333-4333-8333-333333333333";

  const validKeySecret = "pp_live_valid1234567890abcdef1234567890abcdef";
  const validKeyHash = hashApiKey(validKeySecret);

  const readOnlyKeySecret = "pp_live_readonly1234567890abcdef1234567890";
  const readOnlyKeyHash = hashApiKey(readOnlyKeySecret);

  function createTestHarness(customOptions: {
    analyzeOutcome?: any;
    runs?: Map<string, any>;
    reports?: Map<string, any>;
    projects?: Map<string, any>;
  } = {}) {
    const runs = customOptions.runs ?? new Map<string, any>();
    const reports = customOptions.reports ?? new Map<string, any>();
    const projects = customOptions.projects ?? new Map<string, any>([
      [
        projId,
        {
          id: projId,
          organization_id: orgId,
          name: "Acme Landing",
          slug: "acme-landing",
          domain: "example.com",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
    ]);

    const dispatchedInngestEvents: any[] = [];
    const inngestMock = {
      send: vi.fn().mockImplementation(async (event) => {
        dispatchedInngestEvents.push(event);
      }),
    };

    const mockAdminClient = {
      from: (table: string) => {
        if (table === "projects") {
          return {
            select: () => {
              let filterOrgId = "";
              let filterProjId = "";

              const builder: any = {
                eq: (col: string, val: string) => {
                  if (col === "organization_id") filterOrgId = val;
                  if (col === "id") filterProjId = val;
                  return builder;
                },
                order: () => builder,
                limit: () => builder,
                range: (start: number, end: number) => {
                  const list = Array.from(projects.values()).filter(
                    (p) => (!filterOrgId || p.organization_id === filterOrgId) && (!filterProjId || p.id === filterProjId),
                  );
                  return Promise.resolve({
                    data: list.slice(start, end + 1),
                    error: null,
                    count: list.length,
                  });
                },
                maybeSingle: async () => {
                  const list = Array.from(projects.values()).filter(
                    (p) => (!filterOrgId || p.organization_id === filterOrgId) && (!filterProjId || p.id === filterProjId),
                  );
                  return { data: list[0] ?? null, error: null };
                },
                then: (resolve: any) => {
                  const list = Array.from(projects.values()).filter(
                    (p) => (!filterOrgId || p.organization_id === filterOrgId) && (!filterProjId || p.id === filterProjId),
                  );
                  return resolve({ data: list, error: null });
                },
              };
              return builder;
            },
            insert: (item: any) => ({
              select: () => ({
                single: async () => {
                  const id = `proj-${Date.now()}`;
                  const created = { id, ...item, created_at: new Date().toISOString() };
                  projects.set(id, created);
                  return { data: created, error: null };
                },
              }),
            }),
          };
        }

        if (table === "audit_runs") {
          return {
            select: (_cols?: string, _options?: any) => {
              let filterOrgId = "";
              let filterRunId = "";
              let filterProjId = "";

              const builder: any = {
                eq: (col: string, val: string) => {
                  if (col === "organization_id") filterOrgId = val;
                  if (col === "id") filterRunId = val;
                  if (col === "project_id") filterProjId = val;
                  return builder;
                },
                order: () => builder,
                range: (start: number, end: number) => {
                  const list = Array.from(runs.values()).filter(
                    (r) =>
                      (!filterOrgId || r.organization_id === filterOrgId) &&
                      (!filterRunId || r.id === filterRunId) &&
                      (!filterProjId || r.project_id === filterProjId),
                  );
                  return Promise.resolve({
                    data: list.slice(start, end + 1),
                    error: null,
                    count: list.length,
                  });
                },
                maybeSingle: async () => {
                  const list = Array.from(runs.values()).filter(
                    (r) =>
                      (!filterOrgId || r.organization_id === filterOrgId) &&
                      (!filterRunId || r.id === filterRunId),
                  );
                  return { data: list[0] ?? null, error: null };
                },
                then: (resolve: any) => {
                  const list = Array.from(runs.values()).filter(
                    (r) =>
                      (!filterOrgId || r.organization_id === filterOrgId) &&
                      (!filterRunId || r.id === filterRunId),
                  );
                  return resolve({ data: list, count: list.length, error: null });
                },
              };
              return builder;
            },
            update: (updates: any) => {
              let targetId = "";
              let targetStatus = "";
              let matched = false;
              const handler: any = {
                eq: (col: string, val: string) => {
                  if (col === "id") targetId = val;
                  if (col === "status") targetStatus = val;
                  if (targetId) {
                    const run = runs.get(targetId);
                    if (run && (!targetStatus || run.status === targetStatus)) {
                      matched = true;
                      Object.assign(run, updates);
                    }
                  }
                  return handler;
                },
                select: () => handler,
                maybeSingle: async () => ({ data: matched ? { id: targetId } : null, error: null }),
                then: (resolve: any) => resolve({ error: null }),
              };
              return handler;
            },
          };
        }

        if (table === "audit_reports") {
          return {
            select: () => ({
              eq: (_col: string, val: string) => ({
                maybeSingle: async () => {
                  const rep = reports.get(val);
                  return { data: rep ? { report_payload: rep } : null, error: null };
                },
              }),
            }),
          };
        }

        if (table === "monitored_pages") {
          return {
            select: () => ({
              in: () => ({
                neq: () => ({
                  order: () => Promise.resolve({ data: [], error: null }),
                }),
              }),
            }),
          };
        }

        return {} as any;
      },
      rpc: async (fn: string, params: any) => {
        if (fn === "claim_and_create_programmatic_audit_atomic") {
          // Check idempotency in runs map
          const existingRun = Array.from(runs.values()).find(
            (r) => r.organization_id === params.p_org_id && r.idempotency_key === params.p_idempotency_key,
          );

          if (existingRun) {
            if (existingRun.request_fingerprint !== params.p_request_fingerprint) {
              const err: any = new Error("IDEMPOTENCY_KEY_REUSE_WITH_DIFFERENT_PARAMS");
              err.code = "P0409";
              return { data: null, error: err };
            }
            return {
              data: {
                is_existing: true,
                should_dispatch_workflow: false,
                monitored_page_id: existingRun.monitored_page_id,
                run: existingRun,
              },
              error: null,
            };
          }

          // New run
          const newRunId = `run-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
          const now = new Date().toISOString();
          const newRun = {
            id: newRunId,
            organization_id: params.p_org_id,
            project_id: params.p_project_id,
            monitored_page_id: pageId,
            target_url: params.p_canonical_url,
            invocation_type: "api",
            execution_mode: params.p_execution_mode,
            status: "queued",
            idempotency_key: params.p_idempotency_key,
            request_fingerprint: params.p_request_fingerprint,
            created_at: now,
            updated_at: now,
          };
          runs.set(newRunId, newRun);

          return {
            data: {
              is_existing: false,
              should_dispatch_workflow: params.p_execution_mode === "async",
              monitored_page_id: pageId,
              run: newRun,
            },
            error: null,
          };
        }

        return { data: null, error: new Error(`Unknown RPC: ${fn}`) };
      },
    };

    const mockAuditStore: any = {
      persistCompletedAudit: async (
        _orgId: string,
        _projId: string,
        _pId: string,
        runId: string,
        _url: string,
        report: any,
      ) => {
        reports.set(runId, report);
        const run = runs.get(runId);
        if (run) {
          run.status = "completed";
          run.completed_at = new Date().toISOString();
        }
      },
    };

    const lookupKey = async (hash: string) => {
      if (hash === validKeyHash) {
        return {
          id: "key-full-access",
          organization_id: orgId,
          name: "Full Access Key",
          key_prefix: "pp_live_valid1234",
          key_hash: validKeyHash,
          scopes: ["audits:trigger", "audits:read", "projects:read"],
          created_by_user_id: "user-owner",
          revoked_by_user_id: null,
          last_used_at: null,
          created_at: "2026-09-14T00:00:00Z",
          updated_at: "2026-09-14T00:00:00Z",
          expires_at: null,
          revoked_at: null,
        };
      }
      if (hash === readOnlyKeyHash) {
        return {
          id: "key-read-only",
          organization_id: orgId,
          name: "Read Only Key",
          key_prefix: "pp_live_readonly1",
          key_hash: readOnlyKeyHash,
          scopes: ["audits:read", "projects:read"],
          created_by_user_id: "user-owner",
          revoked_by_user_id: null,
          last_used_at: null,
          created_at: "2026-09-14T00:00:00Z",
          updated_at: "2026-09-14T00:00:00Z",
          expires_at: null,
          revoked_at: null,
        };
      }
      return null;
    };

    const app = express();
    app.use(express.json());
    app.use(createApiKeyAuthMiddleware({ lookupKey, touchLastUsed: async () => {} }));
    app.use(
      "/api/v1",
      createProgrammaticRouter({
        supabaseClient: mockAdminClient,
        inngestClient: inngestMock,
        getAuditStore: () => mockAuditStore,
        analyzeUrl: customOptions.analyzeOutcome
          ? vi.fn().mockResolvedValue(customOptions.analyzeOutcome)
          : vi.fn().mockResolvedValue({
              ok: true,
              report: makeMinimalAuditReport("https://example.com/"),
            }),
      }),
    );

    return {
      app,
      runs,
      reports,
      projects,
      inngestMock,
      dispatchedInngestEvents,
    };
  }

  describe("Async Execution Default & Idempotency", () => {
    it("rejects request missing Idempotency-Key header with 400", async () => {
      const { app } = createTestHarness();

      const res = await request(app)
        .post("/api/v1/audits")
        .set("Authorization", `Bearer ${validKeySecret}`)
        .send({ url: "https://example.com" });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toContain("Idempotency-Key");
    });

    it("rejects request without audits:trigger scope with 403 INSUFFICIENT_SCOPE", async () => {
      const { app } = createTestHarness();

      const res = await request(app)
        .post("/api/v1/audits")
        .set("Authorization", `Bearer ${readOnlyKeySecret}`)
        .set("Idempotency-Key", "req-1")
        .send({ url: "https://example.com" });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("INSUFFICIENT_SCOPE");
    });

    it("marks an undispatched queued run failed so its slot can be released", async () => {
      const { app, runs, inngestMock } = createTestHarness();
      inngestMock.send.mockRejectedValueOnce(new Error("dispatch unavailable"));
      const response = await request(app)
        .post("/api/v1/audits")
        .set("Authorization", `Bearer ${validKeySecret}`)
        .set("Idempotency-Key", "failed-dispatch")
        .send({ url: "https://example.com", projectId: projId });
      expect(response.status).toBe(503);
      expect([...runs.values()]).toContainEqual(expect.objectContaining({
        status: "failed", error_code: "DISPATCH_FAILED",
      }));
    });

    it("executes async by default: returns 202 Accepted, dispatches Inngest event, and sets statusUrl", async () => {
      const { app, dispatchedInngestEvents } = createTestHarness();

      const res = await request(app)
        .post("/api/v1/audits")
        .set("Authorization", `Bearer ${validKeySecret}`)
        .set("Idempotency-Key", "async-req-1")
        .send({
          url: "https://example.com",
          projectId: projId,
        });

      expect(res.status).toBe(202);
      expect(res.body.auditRun).toBeDefined();
      expect(res.body.auditRun.status).toBe("queued");
      expect(res.body.auditRun.executionMode).toBe("async");
      expect(res.body.isIdempotentReplay).toBe(false);
      expect(res.body.statusUrl).toBe(`/api/v1/audits/${res.body.auditRun.id}`);
      expect(res.headers.location).toBe(`/api/v1/audits/${res.body.auditRun.id}`);

      expect(dispatchedInngestEvents).toHaveLength(1);
      expect(dispatchedInngestEvents[0].name).toBe(AUDIT_REQUESTED_EVENT);
      expect(dispatchedInngestEvents[0].data.auditRunId).toBe(res.body.auditRun.id);
    });

    it("idempotent replay returns existing run with isIdempotentReplay: true and 0 extra Inngest events", async () => {
      const { app, dispatchedInngestEvents } = createTestHarness();

      const res1 = await request(app)
        .post("/api/v1/audits")
        .set("Authorization", `Bearer ${validKeySecret}`)
        .set("Idempotency-Key", "replay-req-1")
        .send({ url: "https://example.com", projectId: projId });

      expect(res1.status).toBe(202);
      expect(res1.body.isIdempotentReplay).toBe(false);
      expect(dispatchedInngestEvents).toHaveLength(1);

      // Second request with same idempotency key & body
      const res2 = await request(app)
        .post("/api/v1/audits")
        .set("Authorization", `Bearer ${validKeySecret}`)
        .set("Idempotency-Key", "replay-req-1")
        .send({ url: "https://example.com", projectId: projId });

      expect(res2.status).toBe(202);
      expect(res2.body.isIdempotentReplay).toBe(true);
      expect(res2.body.auditRun.id).toBe(res1.body.auditRun.id);
      // Zero additional Inngest events dispatched
      expect(dispatchedInngestEvents).toHaveLength(1);
    });

    it("returns 409 IDEMPOTENCY_KEY_REUSE_WITH_DIFFERENT_PARAMS on fingerprint mismatch", async () => {
      const { app } = createTestHarness();

      await request(app)
        .post("/api/v1/audits")
        .set("Authorization", `Bearer ${validKeySecret}`)
        .set("Idempotency-Key", "reuse-test")
        .send({ url: "https://example.com", projectId: projId });

      // Re-use same key with different URL
      const resMismatch = await request(app)
        .post("/api/v1/audits")
        .set("Authorization", `Bearer ${validKeySecret}`)
        .set("Idempotency-Key", "reuse-test")
        .send({ url: "https://different.com", projectId: projId });

      expect(resMismatch.status).toBe(409);
      expect(resMismatch.body.error.code).toBe("IDEMPOTENCY_KEY_REUSE_WITH_DIFFERENT_PARAMS");
    });
  });

  describe("Mandatory Synchronous Execution Lifecycle (4 Tests)", () => {
    it("1. Synchronous opt-in (?sync=true) executes analysis, persists report, and returns 201 Created", async () => {
      const report = makeMinimalAuditReport("https://example.com/");
      const { app, runs, reports } = createTestHarness({
        analyzeOutcome: { ok: true, report },
      });

      const res = await request(app)
        .post("/api/v1/audits?sync=true")
        .set("Authorization", `Bearer ${validKeySecret}`)
        .set("Idempotency-Key", "sync-test-1")
        .send({ url: "https://example.com", projectId: projId });

      expect(res.status).toBe(201);
      expect(res.body.auditRun).toBeDefined();
      expect(res.body.auditRun.status).toBe("completed");
      expect(res.body.report).toBeDefined();
      expect(res.body.report.scores.overall).toBe(88);
      expect(res.body.isIdempotentReplay).toBe(false);

      // Verify stored in report persistence
      expect(reports.has(res.body.auditRun.id)).toBe(true);
      const storedRun = runs.get(res.body.auditRun.id);
      expect(storedRun.status).toBe("completed");
    });

    it("2. Synchronous analysis failure transitions status to failed and returns error status", async () => {
      const { app, runs } = createTestHarness({
        analyzeOutcome: {
          ok: false,
          status: 502,
          code: "DESTINATION_UNREACHABLE",
          message: "Target server did not respond.",
        },
      });

      const res = await request(app)
        .post("/api/v1/audits?sync=true")
        .set("Authorization", `Bearer ${validKeySecret}`)
        .set("Idempotency-Key", "sync-fail-test")
        .send({ url: "https://example.com", projectId: projId });

      expect(res.status).toBe(502);
      expect(res.body.auditRun.status).toBe("failed");
      expect(res.body.auditRun.errorCode).toBe("DESTINATION_UNREACHABLE");
      expect(res.body.auditRun.errorMessage).toBe("Target server did not respond.");

      const storedRun = runs.get(res.body.auditRun.id);
      expect(storedRun.status).toBe("failed");
      expect(storedRun.error_code).toBe("DESTINATION_UNREACHABLE");
    });

    it("3. Synchronous replay while already running returns 202 with isIdempotentReplay: true", async () => {
      const runs = new Map<string, any>();
      const existingRunId = "run-running-sync";
      runs.set(existingRunId, {
        id: existingRunId,
        organization_id: orgId,
        project_id: projId,
        monitored_page_id: pageId,
        target_url: "https://example.com/",
        invocation_type: "api",
        execution_mode: "sync",
        status: "running",
        idempotency_key: "running-sync-key",
        request_fingerprint: crypto
          .createHash("sha256")
          .update(JSON.stringify({ canonicalUrl: "https://example.com/", projectId: projId }))
          .digest("hex"),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });

      const { app } = createTestHarness({ runs });

      const res = await request(app)
        .post("/api/v1/audits?sync=true")
        .set("Authorization", `Bearer ${validKeySecret}`)
        .set("Idempotency-Key", "running-sync-key")
        .send({ url: "https://example.com", projectId: projId });

      expect(res.status).toBe(202);
      expect(res.body.auditRun.status).toBe("running");
      expect(res.body.isIdempotentReplay).toBe(true);
    });

    it("4. Synchronous replay when already completed returns 200 with report and isIdempotentReplay: true", async () => {
      const runs = new Map<string, any>();
      const reports = new Map<string, any>();
      const existingRunId = "run-completed-sync";
      const report = makeMinimalAuditReport("https://example.com/");

      runs.set(existingRunId, {
        id: existingRunId,
        organization_id: orgId,
        project_id: projId,
        monitored_page_id: pageId,
        target_url: "https://example.com/",
        invocation_type: "api",
        execution_mode: "sync",
        status: "completed",
        idempotency_key: "completed-sync-key",
        request_fingerprint: crypto
          .createHash("sha256")
          .update(JSON.stringify({ canonicalUrl: "https://example.com/", projectId: projId }))
          .digest("hex"),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
      });
      reports.set(existingRunId, report);

      const { app } = createTestHarness({ runs, reports });

      const res = await request(app)
        .post("/api/v1/audits?sync=true")
        .set("Authorization", `Bearer ${validKeySecret}`)
        .set("Idempotency-Key", "completed-sync-key")
        .send({ url: "https://example.com", projectId: projId });

      expect(res.status).toBe(200);
      expect(res.body.auditRun.status).toBe("completed");
      expect(res.body.report).toBeDefined();
      expect(res.body.isIdempotentReplay).toBe(true);
    });
  });

  describe("Observational Read Endpoints", () => {
    it("GET /api/v1/audits/:id retrieves run details and report", async () => {
      const runs = new Map<string, any>();
      const reports = new Map<string, any>();
      const runId = "test-run-read";
      const report = makeMinimalAuditReport("https://example.com/");

      runs.set(runId, {
        id: runId,
        organization_id: orgId,
        project_id: projId,
        monitored_page_id: pageId,
        target_url: "https://example.com/",
        invocation_type: "api",
        execution_mode: "async",
        status: "completed",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      reports.set(runId, report);

      const { app } = createTestHarness({ runs, reports });

      const res = await request(app)
        .get(`/api/v1/audits/${runId}`)
        .set("Authorization", `Bearer ${validKeySecret}`);

      expect(res.status).toBe(200);
      expect(res.body.auditRun.id).toBe(runId);
      expect(res.body.report).toBeDefined();
    });

    it("GET /api/v1/audits lists runs for organization", async () => {
      const runs = new Map<string, any>();
      runs.set("r1", {
        id: "r1",
        organization_id: orgId,
        project_id: projId,
        target_url: "https://example.com/1",
        status: "completed",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      runs.set("r2", {
        id: "r2",
        organization_id: orgId,
        project_id: projId,
        target_url: "https://example.com/2",
        status: "queued",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });

      const { app } = createTestHarness({ runs });

      const res = await request(app)
        .get("/api/v1/audits")
        .set("Authorization", `Bearer ${validKeySecret}`);

      expect(res.status).toBe(200);
      expect(res.body.audits).toHaveLength(2);
      expect(res.body.total).toBe(2);
    });

    it("GET /api/v1/projects lists projects for organization", async () => {
      const { app } = createTestHarness();

      const res = await request(app)
        .get("/api/v1/projects")
        .set("Authorization", `Bearer ${validKeySecret}`);

      expect(res.status).toBe(200);
      expect(res.body.projects).toHaveLength(1);
      expect(res.body.projects[0].name).toBe("Acme Landing");
    });
  });
});
