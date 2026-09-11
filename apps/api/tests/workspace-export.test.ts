import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/http/app.js";
import { MockWorkspaceStore } from "../src/workspace/workspace-store.js";
import { InMemoryAuditLogsStore } from "../src/audit-logs/audit-logs-store.js";
import { AuditLoggerService } from "../src/audit-logs/audit-logger-service.js";
import { WORKSPACE_EXPORT_SCHEMA_VERSION } from "@pagepilot/contracts";

function createTestAppWithWorkspace(
  workspaceStore: MockWorkspaceStore,
  auditStore: InMemoryAuditLogsStore,
) {
  const auditLogger = new AuditLoggerService(auditStore);

  const mockVerifyToken = async (token: string) => {
    if (token === "token-owner") return { id: "user-owner", email: "owner@example.com" };
    if (token === "token-admin") return { id: "user-admin", email: "admin@example.com" };
    if (token === "token-member") return { id: "user-member", email: "member@example.com" };
    if (token === "token-viewer") return { id: "user-viewer", email: "viewer@example.com" };
    if (token === "token-tenant-b") return { id: "user-b", email: "owner-b@example.com" };
    return null;
  };

  const mockResolveWorkspace = async (user: { id: string; email: string }) => {
    if (user.id === "user-b") {
      return {
        user: { id: user.id, email: user.email },
        profile: null,
        organization: {
          id: "org-tenant-b",
          name: "Tenant B Org",
          slug: "tenant-b",
          createdBy: user.id,
          createdAt: "2026-08-27T12:00:00.000Z",
          updatedAt: "2026-08-27T12:00:00.000Z",
        },
        membership: {
          id: "m-b",
          role: "owner" as const,
          organizationId: "org-tenant-b",
          userId: "user-b",
          createdAt: "2026-08-27T12:00:00.000Z",
          updatedAt: "2026-08-27T12:00:00.000Z",
        },
        role: "owner" as const,
      };
    }

    const role =
      user.id === "user-owner"
        ? ("owner" as const)
        : user.id === "user-admin"
        ? ("admin" as const)
        : user.id === "user-member"
        ? ("member" as const)
        : ("viewer" as const);

    return {
      user: { id: user.id, email: user.email },
      profile: null,
      organization: {
        id: "org-tenant-a",
        name: "Tenant A Org",
        slug: "tenant-a",
        createdBy: user.id,
        createdAt: "2026-08-27T12:00:00.000Z",
        updatedAt: "2026-08-27T12:00:00.000Z",
      },
      membership: {
        id: `m-${user.id}`,
        role,
        organizationId: "org-tenant-a",
        userId: user.id,
        createdAt: "2026-08-27T12:00:00.000Z",
        updatedAt: "2026-08-27T12:00:00.000Z",
      },
      role,
    };
  };

  return createApp({
    verifyToken: mockVerifyToken,
    resolveWorkspace: mockResolveWorkspace,
    getWorkspaceStore: () => workspaceStore,
    auditLogger,
    getAuditLogStore: () => auditStore,
  });
}

describe("Workspace Export API (GET /api/workspace/export)", () => {
  const orgA = "org-tenant-a";
  const orgB = "org-tenant-b";

  function populateMockStore(store: MockWorkspaceStore) {
    // 1. organizations
    store.setTableRows("organizations", orgA, [
      { id: orgA, name: "Tenant A Org", slug: "tenant-a", created_at: "2026-08-27T12:00:00.000Z" },
    ]);
    store.setTableRows("organizations", orgB, [
      { id: orgB, name: "Tenant B Org", slug: "tenant-b", created_at: "2026-08-27T12:00:00.000Z" },
    ]);

    // 2. memberships
    store.setTableRows("memberships", orgA, [
      { id: "m-owner", organization_id: orgA, user_id: "user-owner", role: "owner" },
      { id: "m-admin", organization_id: orgA, user_id: "user-admin", role: "admin" },
    ]);

    // 3. projects
    store.setTableRows("projects", orgA, [
      { id: "p1", organization_id: orgA, name: "Project 1", slug: "project-1" },
    ]);

    // 4. monitored_pages
    store.setTableRows("monitored_pages", orgA, [
      { id: "page1", organization_id: orgA, project_id: "p1", canonical_url: "https://example.com" },
    ]);

    // 5. audit_runs
    store.setTableRows("audit_runs", orgA, [
      { id: "run1", organization_id: orgA, monitored_page_id: "page1", status: "completed" },
    ]);

    // 6. audit_reports
    store.setTableRows("audit_reports", orgA, [
      { id: "report1", organization_id: orgA, audit_run_id: "run1", schema_version: "1.0.0" },
    ]);

    // 7. score_snapshots
    store.setTableRows("score_snapshots", orgA, [
      { id: "snap1", organization_id: orgA, audit_report_id: "report1", category: "clarity", score: 85 },
    ]);

    // 8. findings
    store.setTableRows("findings", orgA, [
      { id: "f1", organization_id: orgA, audit_report_id: "report1", title: "Headline ambiguity" },
    ]);

    // 9. recommendations
    store.setTableRows("recommendations", orgA, [
      { id: "rec1", organization_id: orgA, audit_report_id: "report1", title: "Clarify value prop" },
    ]);

    // 10. alerts
    store.setTableRows("alerts", orgA, [
      { id: "alt1", organization_id: orgA, monitored_page_id: "page1", trigger: "score_drop" },
    ]);

    // 11. alert_deliveries
    store.setTableRows("alert_deliveries", orgA, [
      { id: "del1", organization_id: orgA, alert_id: "alt1", recipient: "alerts@example.com" },
    ]);

    // 12. work_items
    store.setTableRows("work_items", orgA, [
      { id: "wi1", organization_id: orgA, title: "Fix header", status: "open" },
    ]);

    // 13. work_item_activities
    store.setTableRows("work_item_activities", orgA, [
      { id: "act1", organization_id: orgA, work_item_id: "wi1", action: "created" },
    ]);

    // 14. report_share_links (with sensitive token_hash that MUST be stripped!)
    store.setTableRows("report_share_links", orgA, [
      {
        id: "link1",
        organization_id: orgA,
        report_id: "report1",
        token_hash: "CRITICAL_SECRET_HASH_DO_NOT_LEAK_123456",
        expires_at: "2026-09-30T12:00:00.000Z",
      },
    ]);

    // 15. integration_connections (with sensitive encrypted_credentials that MUST be stripped!)
    store.setTableRows("integration_connections", orgA, [
      {
        id: "conn1",
        organization_id: orgA,
        provider: "slack",
        name: "Slack Channel",
        encrypted_credentials: "SECRET_ENCRYPTED_KEY_AES256_GCM_9999999",
        status: "active",
      },
    ]);

    // 16. page_analytics_snapshots
    store.setTableRows("page_analytics_snapshots", orgA, [
      { id: "ana1", organization_id: orgA, monitored_page_id: "page1", visitor_count: 1200 },
    ]);

    // 17. audit_screenshots (metadata only!)
    store.setTableRows("audit_screenshots", orgA, [
      {
        id: "shot1",
        organization_id: orgA,
        audit_run_id: "run1",
        storage_path: "orgs/org-tenant-a/desktop.webp",
        perceptual_hash: "d41d8cd98f00b204",
      },
    ]);

    // 18. visual_analysis_reviews
    store.setTableRows("visual_analysis_reviews", orgA, [
      { id: "var1", organization_id: orgA, audit_run_id: "run1", review_status: "approved" },
    ]);

    // 19. visual_diff_results
    store.setTableRows("visual_diff_results", orgA, [
      { id: "vdr1", organization_id: orgA, audit_run_id: "run1", similarity_score: 0.98 },
    ]);

    // 20. page_performance_metrics
    store.setTableRows("page_performance_metrics", orgA, [
      { id: "perf1", organization_id: orgA, audit_run_id: "run1", lcp_ms: 1250 },
    ]);

    // 21. accessibility_evaluations
    store.setTableRows("accessibility_evaluations", orgA, [
      { id: "acc1", organization_id: orgA, audit_run_id: "run1", violations_count: 0 },
    ]);

    // 22. accessibility_evidence
    store.setTableRows("accessibility_evidence", orgA, [
      { id: "ev1", organization_id: orgA, evaluation_id: "acc1", rule_id: "color-contrast" },
    ]);

    // 23. subscriptions
    store.setTableRows("subscriptions", orgA, [
      { id: "sub1", organization_id: orgA, plan_id: "pro", status: "active" },
    ]);

    // 24. usage_records
    store.setTableRows("usage_records", orgA, [
      { id: "usage1", organization_id: orgA, metric: "audit_runs", quantity: 42 },
    ]);

    // 25. tenant_audit_logs
    store.setTableRows("tenant_audit_logs", orgA, [
      { id: "log1", organization_id: orgA, action: "member.invited", entity_type: "member" },
    ]);

    // 26. api_keys
    store.setTableRows("api_keys", orgA, [
      {
        id: "key1",
        organization_id: orgA,
        name: "CI Key",
        key_prefix: "pp_live_abcd",
        scopes: ["audits:trigger"],
        created_by_user_id: "user-owner",
        created_at: "2026-09-14T00:00:00.000Z",
        updated_at: "2026-09-14T00:00:00.000Z",
      },
    ]);
  }

  it("allows organization owner to export all 26 tables with streaming headers and zero secret leakage", async () => {
    const store = new MockWorkspaceStore();
    populateMockStore(store);
    const auditStore = new InMemoryAuditLogsStore();
    const app = createTestAppWithWorkspace(store, auditStore);

    const res = await request(app)
      .get("/api/workspace/export")
      .set("Authorization", "Bearer token-owner");

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/json");
    expect(res.headers["content-disposition"]).toContain('attachment; filename="pagepilot-workspace-export-tenant-a-');
    expect(res.headers["transfer-encoding"]).toBe("chunked");

    const exportData = JSON.parse(res.text);

    // Schema version and notice
    expect(exportData.schemaVersion).toBe(WORKSPACE_EXPORT_SCHEMA_VERSION);
    expect(exportData.organizationId).toBe(orgA);
    expect(exportData.notice).toContain("Binary screenshot image files are not bundled");

    // All 26 tables present
    const tableKeys = Object.keys(exportData.tables);
    expect(tableKeys).toHaveLength(26);
    expect(tableKeys).toEqual(
      expect.arrayContaining([
        "organizations",
        "memberships",
        "projects",
        "monitored_pages",
        "audit_runs",
        "audit_reports",
        "score_snapshots",
        "findings",
        "recommendations",
        "alerts",
        "alert_deliveries",
        "work_items",
        "work_item_activities",
        "report_share_links",
        "integration_connections",
        "page_analytics_snapshots",
        "audit_screenshots",
        "visual_analysis_reviews",
        "visual_diff_results",
        "page_performance_metrics",
        "accessibility_evaluations",
        "accessibility_evidence",
        "subscriptions",
        "usage_records",
        "tenant_audit_logs",
        "api_keys",
      ]),
    );

    // Verify row content and relational integrity
    expect(exportData.tables.organizations[0].name).toBe("Tenant A Org");
    expect(exportData.tables.projects[0].name).toBe("Project 1");
    expect(exportData.tables.monitored_pages[0].canonical_url).toBe("https://example.com");
    expect(exportData.tables.findings[0].title).toBe("Headline ambiguity");
    expect(exportData.tables.score_snapshots[0].score).toBe(85);
    expect(exportData.tables.audit_screenshots[0].perceptual_hash).toBe("d41d8cd98f00b204");

    // CRITICAL: Exclusion of secrets
    expect(exportData.tables.report_share_links[0].id).toBe("link1");
    expect(exportData.tables.report_share_links[0].token_hash).toBeUndefined();
    expect(res.text).not.toContain("CRITICAL_SECRET_HASH");

    expect(exportData.tables.integration_connections[0].id).toBe("conn1");
    expect(exportData.tables.integration_connections[0].encrypted_credentials).toBeUndefined();
    expect(res.text).not.toContain("SECRET_ENCRYPTED_KEY");

    expect(exportData.tables.api_keys[0].id).toBe("key1");
    expect(exportData.tables.api_keys[0].key_hash).toBeUndefined();

    // Verify audit log recorded
    const { logs } = await auditStore.query(orgA, { format: "json", limit: 10, offset: 0 });
    expect(logs.some((l) => l.action === "workspace.exported")).toBe(true);
  });

  it("allows organization admin to export workspace data", async () => {
    const store = new MockWorkspaceStore();
    populateMockStore(store);
    const auditStore = new InMemoryAuditLogsStore();
    const app = createTestAppWithWorkspace(store, auditStore);

    const res = await request(app)
      .get("/api/workspace/export")
      .set("Authorization", "Bearer token-admin");

    expect(res.status).toBe(200);
    const data = JSON.parse(res.text);
    expect(data.tables.projects).toHaveLength(1);
  });

  it("forbids member and viewer roles from exporting workspace data", async () => {
    const store = new MockWorkspaceStore();
    populateMockStore(store);
    const auditStore = new InMemoryAuditLogsStore();
    const app = createTestAppWithWorkspace(store, auditStore);

    const memberRes = await request(app)
      .get("/api/workspace/export")
      .set("Authorization", "Bearer token-member");
    expect(memberRes.status).toBe(403);
    expect(memberRes.body.error.code).toBe("FORBIDDEN");

    const viewerRes = await request(app)
      .get("/api/workspace/export")
      .set("Authorization", "Bearer token-viewer");
    expect(viewerRes.status).toBe(403);
    expect(viewerRes.body.error.code).toBe("FORBIDDEN");
  });

  it("enforces tenant boundary: tenant B receives only tenant B data", async () => {
    const store = new MockWorkspaceStore();
    populateMockStore(store);
    const auditStore = new InMemoryAuditLogsStore();
    const app = createTestAppWithWorkspace(store, auditStore);

    const res = await request(app)
      .get("/api/workspace/export")
      .set("Authorization", "Bearer token-tenant-b");

    expect(res.status).toBe(200);
    const data = JSON.parse(res.text);

    expect(data.organizationId).toBe(orgB);
    expect(data.tables.organizations[0].name).toBe("Tenant B Org");
    // Tenant B has 0 projects in store
    expect(data.tables.projects).toHaveLength(0);
    expect(data.tables.monitored_pages).toHaveLength(0);
    expect(res.text).not.toContain("Tenant A Org");
  });
});
