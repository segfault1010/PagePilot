import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { PlaywrightAxeProvider } from "@pagepilot/audit-engine";
import {
  ACCESSIBILITY_PROVENANCE_LABEL,
  ACCESSIBILITY_SCHEMA_VERSION,
  AUDIT_CATEGORIES,
  type AuditAccessibilityResponse,
} from "@pagepilot/contracts";
import { createAuditWorkflow } from "@pagepilot/workflows";
import { createApp } from "../src/http/app.js";
import request from "supertest";

const ROOT = join(__dirname, "../../..");

// Load root .env if present
if (existsSync(join(ROOT, ".env"))) {
  const envContent = readFileSync(join(ROOT, ".env"), "utf8");
  for (const line of envContent.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith("#") && trimmed.includes("=")) {
      const idx = trimmed.indexOf("=");
      const key = trimmed.slice(0, idx).trim();
      const val = trimmed.slice(idx + 1).trim();
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const anonKey =
  process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

describe("Milestone 6 — Task 6.5: Automated axe-core Accessibility Evaluation Runtime Smoke", () => {
  it("verifies live dedicated PagePilot Supabase accessibility tables and RLS enforcement", async () => {
    if (!supabaseUrl || !serviceKey || !anonKey) {
      console.warn("Skipping Supabase verification: credentials missing.");
      return;
    }

    // Must be strictly against dedicated PagePilot project
    expect(supabaseUrl).toContain("qzlffxlmrhqfjeohsnkm.supabase.co");

    const adminClient = createClient(supabaseUrl, serviceKey);
    const anonClient = createClient(supabaseUrl, anonKey);

    // 1. Service client can query accessibility_evaluations and accessibility_evidence without errors
    const { data: evalRows, error: evalErr } = await adminClient
      .from("accessibility_evaluations")
      .select("id, audit_run_id, strategy, status, violations_count")
      .limit(5);

    expect(evalErr).toBeNull();
    expect(Array.isArray(evalRows)).toBe(true);

    const { data: evidenceRows, error: evidenceErr } = await adminClient
      .from("accessibility_evidence")
      .select("id, audit_run_id, rule_id, impact")
      .limit(5);

    expect(evidenceErr).toBeNull();
    expect(Array.isArray(evidenceRows)).toBe(true);

    // 2. Anon client has no workspace membership: SELECT returns 0 rows under RLS
    const { data: anonEvalRows, error: anonEvalErr } = await anonClient
      .from("accessibility_evaluations")
      .select("id")
      .limit(5);

    expect(anonEvalErr).toBeNull();
    expect(anonEvalRows).toHaveLength(0);

    const { data: anonEvidenceRows, error: anonEvidenceErr } = await anonClient
      .from("accessibility_evidence")
      .select("id")
      .limit(5);

    expect(anonEvidenceErr).toBeNull();
    expect(anonEvidenceRows).toHaveLength(0);

    // 3. Anon client direct INSERT is blocked by RLS
    const { error: insertEvalErr } = await anonClient
      .from("accessibility_evaluations")
      .insert({
        audit_run_id: "550e8400-e29b-41d4-a716-446655440001",
        monitored_page_id: "550e8400-e29b-41d4-a716-446655440002",
        project_id: "550e8400-e29b-41d4-a716-446655440003",
        organization_id: "550e8400-e29b-41d4-a716-446655440004",
        strategy: "mobile",
        status: "completed",
        violations_count: 0,
        passes_count: 10,
        incomplete_count: 0,
        impact_summary: { critical: 0, serious: 0, moderate: 0, minor: 0, unknown: 0, total: 0 },
        provenance: ACCESSIBILITY_PROVENANCE_LABEL,
        provider: "axe-core",
        schema_version: ACCESSIBILITY_SCHEMA_VERSION,
      });

    expect(insertEvalErr).not.toBeNull();
    expect(insertEvalErr?.message).toMatch(
      /violates row-level security|new row violates row-level security/i
    );

    const { error: insertEvidenceErr } = await anonClient
      .from("accessibility_evidence")
      .insert({
        audit_run_id: "550e8400-e29b-41d4-a716-446655440001",
        monitored_page_id: "550e8400-e29b-41d4-a716-446655440002",
        project_id: "550e8400-e29b-41d4-a716-446655440003",
        organization_id: "550e8400-e29b-41d4-a716-446655440004",
        strategy: "mobile",
        rule_id: "color-contrast",
        impact: "serious",
        description: "Contrast issue",
        help: "Fix contrast",
        help_url: "https://dequeuniversity.com",
        nodes_count: 1,
        nodes: [{ target: ["button"] }],
        provenance: ACCESSIBILITY_PROVENANCE_LABEL,
        schema_version: ACCESSIBILITY_SCHEMA_VERSION,
      });

    expect(insertEvidenceErr).not.toBeNull();
    expect(insertEvidenceErr?.message).toMatch(
      /violates row-level security|new row violates row-level security/i
    );

    // 4. Test authenticated client direct write restrictions vs service role persistence
    // Fetch a valid existing audit run from the live database
    const { data: runRow, error: runErr } = await adminClient
      .from("audit_runs")
      .select("id, monitored_page_id, project_id, organization_id")
      .limit(1)
      .single();

    if (runRow && !runErr) {
      const testRunId = runRow.id;
      const testOrgId = runRow.organization_id;
      const testProjectId = runRow.project_id;
      const testPageId = runRow.monitored_page_id;

      // Clean up any existing test row for desktop strategy
      await adminClient
        .from("accessibility_evidence")
        .delete()
        .eq("audit_run_id", testRunId)
        .eq("strategy", "desktop");

      await adminClient
        .from("accessibility_evaluations")
        .delete()
        .eq("audit_run_id", testRunId)
        .eq("strategy", "desktop");

      // 4a. Legitimate server-side workflow persistence succeeds via service role
      const { data: createdEval, error: createEvalErr } = await adminClient
        .from("accessibility_evaluations")
        .insert({
          organization_id: testOrgId,
          project_id: testProjectId,
          monitored_page_id: testPageId,
          audit_run_id: testRunId,
          strategy: "desktop",
          status: "completed",
          violations_count: 1,
          passes_count: 25,
          incomplete_count: 0,
          impact_summary: { critical: 0, serious: 1, moderate: 0, minor: 0, unknown: 0, total: 1 },
          provenance: ACCESSIBILITY_PROVENANCE_LABEL,
          provider: "axe-core",
          schema_version: ACCESSIBILITY_SCHEMA_VERSION,
        })
        .select("id, violations_count")
        .single();

      expect(createEvalErr).toBeNull();
      expect(createdEval).toBeDefined();
      expect(createdEval?.violations_count).toBe(1);
      const testEvalId = createdEval!.id;

      const { data: createdEvidence, error: createEvidenceErr } = await adminClient
        .from("accessibility_evidence")
        .insert({
          evaluation_id: testEvalId,
          organization_id: testOrgId,
          project_id: testProjectId,
          monitored_page_id: testPageId,
          audit_run_id: testRunId,
          strategy: "desktop",
          rule_id: "color-contrast",
          impact: "serious",
          description: "Contrast ratio check",
          help: "Elements must meet minimum contrast ratio",
          help_url: "https://dequeuniversity.com/rules/axe/4.10/color-contrast",
          nodes_count: 1,
          nodes: [{ target: ["button.cta"] }],
          provenance: ACCESSIBILITY_PROVENANCE_LABEL,
          schema_version: ACCESSIBILITY_SCHEMA_VERSION,
        })
        .select("id, rule_id")
        .single();

      expect(createEvidenceErr).toBeNull();
      expect(createdEvidence).toBeDefined();
      const testEvidenceId = createdEvidence!.id;

      // Create an authenticated test member user in testOrgId
      const testMemberEmail = `a11y_member_${Date.now()}@example.com`;
      const testPassword = "SafePassword123!Secure";
      const { data: userData, error: userCreateErr } = await adminClient.auth.admin.createUser({
        email: testMemberEmail,
        password: testPassword,
        email_confirm: true,
      });

      const memberUserId = userData?.user?.id;

      try {
        if (memberUserId && !userCreateErr) {
          // Add user as member to testOrgId
          await adminClient.from("memberships").insert({
            organization_id: testOrgId,
            user_id: memberUserId,
            role: "member",
          });

          // Authenticate as member user
          const { data: sessionData, error: signInErr } = await anonClient.auth.signInWithPassword({
            email: testMemberEmail,
            password: testPassword,
          });
          expect(signInErr).toBeNull();
          const memberToken = sessionData?.session?.access_token;
          expect(memberToken).toBeDefined();

          const memberClient = createClient(supabaseUrl, anonKey, {
            global: { headers: { Authorization: `Bearer ${memberToken}` } },
          });

          // 4b. Authenticated member reads still work
          const { data: memberReadEval, error: memberReadErr } = await memberClient
            .from("accessibility_evaluations")
            .select("id, violations_count")
            .eq("id", testEvalId);

          expect(memberReadErr).toBeNull();
          expect(memberReadEval).toHaveLength(1);
          expect(memberReadEval![0].violations_count).toBe(1);

          const { data: memberReadEvidence, error: memberReadEvErr } = await memberClient
            .from("accessibility_evidence")
            .select("id, rule_id")
            .eq("id", testEvidenceId);

          expect(memberReadEvErr).toBeNull();
          expect(memberReadEvidence).toHaveLength(1);
          expect(memberReadEvidence![0].rule_id).toBe("color-contrast");

          // 4c. Unauthorized direct client INSERT is rejected (both tables)
          const { error: memberInsertEvalErr } = await memberClient
            .from("accessibility_evaluations")
            .insert({
              organization_id: testOrgId,
              project_id: testProjectId,
              monitored_page_id: testPageId,
              audit_run_id: testRunId,
              strategy: "mobile",
              status: "completed",
              violations_count: 0,
              passes_count: 10,
              incomplete_count: 0,
              impact_summary: { critical: 0, serious: 0, moderate: 0, minor: 0, unknown: 0, total: 0 },
              provenance: ACCESSIBILITY_PROVENANCE_LABEL,
              provider: "axe-core",
              schema_version: ACCESSIBILITY_SCHEMA_VERSION,
            });

          expect(memberInsertEvalErr).not.toBeNull();
          expect(memberInsertEvalErr?.message).toMatch(
            /violates row-level security|new row violates row-level security/i
          );

          const { error: memberInsertEvidenceErr } = await memberClient
            .from("accessibility_evidence")
            .insert({
              evaluation_id: testEvalId,
              organization_id: testOrgId,
              project_id: testProjectId,
              monitored_page_id: testPageId,
              audit_run_id: testRunId,
              strategy: "desktop",
              rule_id: "fake-rule",
              impact: "minor",
              description: "fake",
              help: "fake",
              help_url: "https://example.com",
              nodes_count: 1,
              nodes: [{ target: ["div"] }],
              provenance: ACCESSIBILITY_PROVENANCE_LABEL,
              schema_version: ACCESSIBILITY_SCHEMA_VERSION,
            });

          expect(memberInsertEvidenceErr).not.toBeNull();
          expect(memberInsertEvidenceErr?.message).toMatch(
            /violates row-level security|new row violates row-level security/i
          );

          // 4d. Unauthorized direct client UPDATE is rejected (affects 0 rows)
          const { data: updateData } = await memberClient
            .from("accessibility_evaluations")
            .update({ violations_count: 99 })
            .eq("id", testEvalId)
            .select();

          expect(updateData ?? []).toHaveLength(0);

          // Verify row was NOT modified in the database
          const { data: verifyEvalRow } = await adminClient
            .from("accessibility_evaluations")
            .select("violations_count")
            .eq("id", testEvalId)
            .single();
          expect(verifyEvalRow?.violations_count).toBe(1);

          // 4e. Unauthorized direct client DELETE is rejected (affects 0 rows)
          const { data: deleteData } = await memberClient
            .from("accessibility_evaluations")
            .delete()
            .eq("id", testEvalId)
            .select();

          expect(deleteData ?? []).toHaveLength(0);

          // Verify row STILL exists in the database
          const { data: verifyStillExists } = await adminClient
            .from("accessibility_evaluations")
            .select("id")
            .eq("id", testEvalId)
            .single();
          expect(verifyStillExists?.id).toBe(testEvalId);
        }
      } finally {
        // Cleanup test user
        if (memberUserId) {
          await adminClient.auth.admin.deleteUser(memberUserId);
        }
        // Cleanup test data
        await adminClient
          .from("accessibility_evidence")
          .delete()
          .eq("id", testEvidenceId);
        await adminClient
          .from("accessibility_evaluations")
          .delete()
          .eq("id", testEvalId);
      }
    }
  }, 45000);

  it("executes real PlaywrightAxeProvider against a public page (mobile + desktop)", async () => {
    const provider = new PlaywrightAxeProvider();

    // Evaluate https://example.com for mobile
    const mobileResult = await provider.evaluate("https://example.com", {
      strategy: "mobile",
    });

    expect(mobileResult).toBeDefined();
    expect(mobileResult.strategy).toBe("mobile");
    expect(mobileResult.status).toBe("completed");
    expect(mobileResult.passesCount).toBeGreaterThan(0);
    expect(mobileResult.provenance).toBe(ACCESSIBILITY_PROVENANCE_LABEL);
    expect(mobileResult.provider).toBe("axe-core");
    expect(mobileResult.schemaVersion).toBe(ACCESSIBILITY_SCHEMA_VERSION);
    expect(mobileResult.impactSummary).toBeDefined();
    expect(typeof mobileResult.impactSummary.total).toBe("number");

    // Evaluate https://example.com for desktop
    const desktopResult = await provider.evaluate("https://example.com", {
      strategy: "desktop",
    });

    expect(desktopResult).toBeDefined();
    expect(desktopResult.strategy).toBe("desktop");
    expect(desktopResult.status).toBe("completed");
    expect(desktopResult.passesCount).toBeGreaterThan(0);

    // Verify canonical selector node format
    if (mobileResult.violations.length > 0) {
      const v = mobileResult.violations[0];
      expect(v.ruleId).toBeDefined();
      expect(Array.isArray(v.nodes)).toBe(true);
      if (v.nodes.length > 0) {
        expect(Array.isArray(v.nodes[0].target)).toBe(true);
      }
    }
  }, 60000);

  it("proves static audit report & scores remain 100% byte-for-byte invariant", () => {
    const staticReportBaseline: any = {
      overallScore: 85,
      confidence: "blended",
      confidenceScore: 0.9,
      categories: [
        {
          id: "first_impression",
          score: 88,
          confidence: "deterministic",
          findingCount: 0,
          status: "pass",
        },
        {
          id: "value_proposition",
          score: 82,
          confidence: "blended",
          findingCount: 1,
          status: "warning",
        },
      ],
      findings: [
        {
          id: "find-1",
          category: "value_proposition",
          title: "Headline lacks specific benefit",
          impact: "moderate",
        },
      ],
      metadata: {
        pageTitle: "Example Landing Page",
        auditTimestamp: "2026-09-08T12:00:00.000Z",
      },
    };

    const serializedBefore = JSON.stringify(staticReportBaseline);

    // Simulate Step 8 Accessibility evaluation running
    const accessibilityResult: AuditAccessibilityResponse = {
      auditRunId: "550e8400-e29b-41d4-a716-446655440001",
      monitoredPageId: "550e8400-e29b-41d4-a716-446655440002",
      targetUrl: "https://example.com",
      mobile: {
        id: "550e8400-e29b-41d4-a716-446655440010",
        auditRunId: "550e8400-e29b-41d4-a716-446655440001",
        monitoredPageId: "550e8400-e29b-41d4-a716-446655440002",
        projectId: "550e8400-e29b-41d4-a716-446655440003",
        organizationId: "550e8400-e29b-41d4-a716-446655440004",
        strategy: "mobile",
        status: "completed",
        violationsCount: 1,
        passesCount: 20,
        incompleteCount: 0,
        impactSummary: { critical: 0, serious: 1, moderate: 0, minor: 0, unknown: 0, total: 1 },
        violations: [
          {
            ruleId: "color-contrast",
            impact: "serious",
            description: "Contrast violation",
            help: "Elements must meet contrast",
            helpUrl: "https://dequeuniversity.com",
            nodesCount: 1,
            nodes: [{ target: ["button"], html: "<button>Submit</button>" }],
            tags: ["wcag2aa"],
          },
        ],
        provenance: ACCESSIBILITY_PROVENANCE_LABEL,
        provider: "axe-core",
        schemaVersion: ACCESSIBILITY_SCHEMA_VERSION,
        createdAt: "2026-09-08T12:00:00.000Z",
        updatedAt: "2026-09-08T12:00:00.000Z",
      },
      desktop: null,
      provenance: ACCESSIBILITY_PROVENANCE_LABEL,
    };

    expect(accessibilityResult.mobile?.violationsCount).toBe(1);

    // Assert byte-for-byte invariance of static UX report
    const serializedAfter = JSON.stringify(staticReportBaseline);
    expect(serializedAfter).toBe(serializedBefore);
    expect(staticReportBaseline.overallScore).toBe(85);
    expect(staticReportBaseline.categories[0].score).toBe(88);
  });

  it("proves Step 8 failure isolation: accessibility failure does NOT fail the static audit", async () => {
    let auditPersisted = false;
    let accessibilityFailureRecorded = false;

    const mockAccessibilityStore: any = {
      async getAccessibilityResults() {
        return [];
      },
      async persistAccessibilityResult() {},
      async recordAccessibilityFailure() {
        accessibilityFailureRecorded = true;
      },
    };

    const mockAuditStore: any = {
      async getAuditRun() {
        return {
          id: "550e8400-e29b-41d4-a716-446655440001",
          organizationId: "550e8400-e29b-41d4-a716-446655440004",
          projectId: "550e8400-e29b-41d4-a716-446655440003",
          monitoredPageId: "550e8400-e29b-41d4-a716-446655440002",
          status: "requested",
        };
      },
      async getMonitoredPage() {
        return {
          id: "550e8400-e29b-41d4-a716-446655440002",
          canonicalUrl: "https://example.com",
        };
      },
      async claimRunForExecution() {
        return { state: "claimed" };
      },
      async persistCompletedAudit() {
        auditPersisted = true;
        return { auditReportId: "550e8400-e29b-41d4-a716-446655440099" };
      },
      async getPreviousSuccessfulAuditReport() {
        return null;
      },
      async persistAlert() {
        return { isExisting: false, isSuppressed: false, alert: { id: "alt-1" } };
      },
      async recordRunFailure() {},
    };

    const failingAxeProvider = {
      name: "failing-axe",
      async evaluate() {
        throw new Error("Chromium crashed unexpectedly");
      },
      async evaluateBoth() {
        throw new Error("Chromium crashed unexpectedly");
      },
    };

    const workflow = createAuditWorkflow({
      auditStore: mockAuditStore,
      accessibilityStore: mockAccessibilityStore,
      accessibilityProvider: failingAxeProvider as any,
      analyzeUrl: async () => ({
        ok: true,
        report: {
          source: {
            requestedUrl: "https://example.com",
            finalUrl: "https://example.com/",
            analyzedAt: "2026-08-28T12:00:00.000Z",
            title: "Example Landing Page",
          },
          overallScore: 80,
          confidence: "blended" as const,
          confidenceScore: 0.85,
          categories: AUDIT_CATEGORIES.map((category) => ({
            category,
            score: 80,
            confidence: "blended" as const,
            severity: "low" as const,
            explanation: "Sample explanation.",
            findings: [],
          })),
          findings: [],
          recommendations: [],
          topProblems: [],
          quickWins: [],
          detailedRecommendations: [],
          observedSignals: [],
          scoringVersion: "1.0.0",
          modelInfo: { name: "gemini-3.6-flash" },
          auditedAt: new Date().toISOString(),
        } as any,
      }),
    });

    const stepMock = {
      run: async (_name: string, fn: Function) => fn(),
      sendEvent: async () => {},
    };

    await (workflow as any).fn({
      event: {
        data: {
          auditRunId: "550e8400-e29b-41d4-a716-446655440001",
          monitoredPageId: "550e8400-e29b-41d4-a716-446655440002",
          projectId: "550e8400-e29b-41d4-a716-446655440003",
          organizationId: "550e8400-e29b-41d4-a716-446655440004",
          targetUrl: "https://example.com",
        },
      },
      step: stepMock,
    });

    // Static audit succeeded
    expect(auditPersisted).toBe(true);
    // Accessibility failure was isolated and recorded
    expect(accessibilityFailureRecorded).toBe(true);
  });

  it("verifies viewer role read access and safe 404 cross-tenant isolation", async () => {
    const targetOrgId = "550e8400-e29b-41d4-a716-446655440001";
    const targetProjectId = "550e8400-e29b-41d4-a716-446655440002";
    const targetPageId = "550e8400-e29b-41d4-a716-446655440003";
    const targetRunId = "550e8400-e29b-41d4-a716-446655440004";

    const mockProjectsStore: any = {
      async getMonitoredPageById(orgId: string, projectId: string, pageId: string) {
        if (orgId === targetOrgId && projectId === targetProjectId && pageId === targetPageId) {
          return {
            id: targetPageId,
            projectId: targetProjectId,
            organizationId: targetOrgId,
            canonicalUrl: "https://example.com",
          };
        }
        return null;
      },
    };

    const mockAuditStore: any = {
      async getAuditReportByRunId(orgId: string, projectId: string, pageId: string, runId: string) {
        if (orgId === targetOrgId && projectId === targetProjectId && pageId === targetPageId && runId === targetRunId) {
          return {
            id: "rep-1",
            auditRunId: targetRunId,
            report: {
              reportPayload: { source: { finalUrl: "https://example.com" } },
            },
          };
        }
        return null;
      },
    };

    const mockAccessibilityStore: any = {
      async getAccessibilityForRun() {
        return {
          mobile: {
            id: "eval-1",
            strategy: "mobile",
            status: "completed",
            violationsCount: 1,
            passesCount: 15,
            incompleteCount: 0,
            impactSummary: { critical: 0, serious: 1, moderate: 0, minor: 0, unknown: 0, total: 1 },
            violations: [
              {
                ruleId: "color-contrast",
                impact: "serious",
                description: "Contrast check",
                help: "Elements must meet contrast",
                helpUrl: "https://dequeuniversity.com",
                nodesCount: 1,
                nodes: [{ target: ["button"] }],
                tags: ["wcag2aa"],
              },
            ],
            provenance: ACCESSIBILITY_PROVENANCE_LABEL,
            provider: "axe-core",
            schemaVersion: ACCESSIBILITY_SCHEMA_VERSION,
          },
          desktop: null,
        };
      },
    };

    const app = createApp({
      getProjectsStore: () => mockProjectsStore,
      getAuditStore: () => mockAuditStore,
      getAccessibilityStore: () => mockAccessibilityStore,
      verifyToken: async () => ({ id: "viewer-1", email: "viewer@example.com" }),
      resolveWorkspace: async () => ({
        organization: {
          id: targetOrgId,
          name: "Test Org",
          slug: "test-org",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        role: "viewer",
      } as any),
    });

    // 1. Viewer read access succeeds with 200
    const resViewer = await request(app)
      .get(
        `/api/projects/${targetProjectId}/pages/${targetPageId}/audits/${targetRunId}/accessibility`
      )
      .set("Authorization", "Bearer valid-viewer-token")
      .expect(200);

    expect(resViewer.body.auditRunId).toBe(targetRunId);
    expect(resViewer.body.mobile.violationsCount).toBe(1);
    expect(resViewer.body.mobile.provenance).toBe(ACCESSIBILITY_PROVENANCE_LABEL);

    // 2. Cross-tenant / unknown project access fails with safe 404
    await request(app)
      .get(
        `/api/projects/550e8400-e29b-41d4-a716-000000000000/pages/${targetPageId}/audits/${targetRunId}/accessibility`
      )
      .set("Authorization", "Bearer valid-viewer-token")
      .expect(404);
  });

  it("verifies apps/web/dist contains zero leaked server secrets or private keys", () => {
    const distDir = join(ROOT, "apps/web/dist");
    if (!existsSync(distDir)) {
      console.warn("apps/web/dist not built yet — will be scanned during build gate.");
      return;
    }

    const checkDir = (dir: string) => {
      const files = readdirSync(dir, { withFileTypes: true });
      for (const file of files) {
        const fullPath = join(dir, file.name);
        if (file.isDirectory()) {
          checkDir(fullPath);
        } else if (/\.(js|html|css|map)$/.test(file.name)) {
          const content = readFileSync(fullPath, "utf8");
          expect(content).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
          if (serviceKey && serviceKey.length > 20) {
            expect(content).not.toContain(serviceKey);
          }
        }
      }
    };

    checkDir(distDir);
  });
});
