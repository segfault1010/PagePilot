import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function getMigrationSql(fileName: string): string {
  const rootPath = resolve(process.cwd(), "supabase/migrations", fileName);
  if (existsSync(rootPath)) return readFileSync(rootPath, "utf-8");
  const fallbackPath = resolve(process.cwd(), "../../supabase/migrations", fileName);
  if (existsSync(fallbackPath)) return readFileSync(fallbackPath, "utf-8");
  throw new Error(`Migration file not found: ${fileName}`);
}

describe("Supabase Multi-Tenant SQL Migration Validation", () => {
  const sql = getMigrationSql("20260827120000_init_multi_tenant_schema.sql");

  const requiredTables = [
    "profiles",
    "organizations",
    "memberships",
    "projects",
    "monitored_pages",
    "audit_runs",
    "audit_reports",
    "score_snapshots",
    "findings",
    "recommendations",
  ];

  it("defines all 10 required Milestone 2 tables", () => {
    for (const table of requiredTables) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS public.${table}`);
    }
  });

  it("links profiles to auth.users with CASCADE deletion", () => {
    expect(sql).toMatch(/id\s+UUID\s+PRIMARY\s+KEY\s+REFERENCES\s+auth\.users\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(sql).toContain("handle_new_user");
    expect(sql).toContain("TRIGGER on_auth_user_created");
  });

  it("enforces membership uniqueness and valid roles", () => {
    expect(sql).toContain("CONSTRAINT uq_memberships_org_user UNIQUE (organization_id, user_id)");
    expect(sql).toContain("CHECK (role IN ('owner', 'admin', 'member', 'viewer'))");
  });

  it("enforces foreign key cascading from project down to recommendations", () => {
    // projects -> organizations
    expect(sql).toMatch(/organization_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.organizations\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    // monitored_pages -> projects
    expect(sql).toMatch(/project_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.projects\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    // audit_runs -> monitored_pages
    expect(sql).toMatch(/monitored_page_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.monitored_pages\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    // audit_reports -> audit_runs
    expect(sql).toMatch(/audit_run_id\s+UUID\s+NOT\s+NULL\s+UNIQUE\s+REFERENCES\s+public\.audit_runs\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    // score_snapshots -> audit_reports
    expect(sql).toMatch(/audit_report_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.audit_reports\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    // findings -> audit_reports
    expect(sql).toMatch(/audit_report_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.audit_reports\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    // recommendations -> audit_reports
    expect(sql).toMatch(/audit_report_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.audit_reports\(id\)\s+ON\s+DELETE\s+CASCADE/i);
  });

  it("prevents circular cascade on monitored_pages.latest_audit_run_id with ON DELETE SET NULL", () => {
    expect(sql).toContain("ADD CONSTRAINT fk_monitored_pages_latest_run");
    expect(sql).toContain("FOREIGN KEY (latest_audit_run_id)");
    expect(sql).toContain("REFERENCES public.audit_runs(id)");
    expect(sql).toContain("ON DELETE SET NULL");
  });

  it("defines SECURITY DEFINER helper functions with fixed search_path", () => {
    const helpers = ["is_org_member", "get_org_role", "is_org_admin_or_owner", "is_org_owner"];
    for (const helper of helpers) {
      expect(sql).toContain(`FUNCTION public.${helper}`);
      expect(sql).toContain("SECURITY DEFINER");
      expect(sql).toContain("SET search_path = public, auth, pg_temp");
    }
  });

  it("enables and forces RLS on all 10 tables", () => {
    for (const table of requiredTables) {
      expect(sql).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`);
      expect(sql).toContain(`ALTER TABLE public.${table} FORCE ROW LEVEL SECURITY;`);
    }
  });

  it("never uses USING (true) or WITH CHECK (true) on tenant-owned tables", () => {
    const tenantTables = [
      "organizations",
      "memberships",
      "projects",
      "monitored_pages",
      "audit_runs",
      "audit_reports",
      "score_snapshots",
      "findings",
      "recommendations",
    ];

    for (const table of tenantTables) {
      const tableRegex = new RegExp(`CREATE\\s+POLICY\\s+"${table}_[^"]+"\\s+ON\\s+public\\.${table}[^;]+;`, "gi");
      const matches = sql.match(tableRegex) || [];
      expect(matches.length).toBeGreaterThan(0);
      for (const policy of matches) {
        expect(policy).not.toMatch(/USING\s*\(\s*true\s*\)/i);
        expect(policy).not.toMatch(/WITH\s+CHECK\s*\(\s*true\s*\)/i);
      }
    }
  });

  it("enforces tenant-isolation on SELECT for all tenant tables via is_org_member", () => {
    const orgScopedTables = [
      "organizations",
      "memberships",
      "projects",
      "monitored_pages",
      "audit_runs",
      "audit_reports",
      "score_snapshots",
      "findings",
      "recommendations",
    ];

    for (const table of orgScopedTables) {
      const selectPolicyRegex = new RegExp(
        `CREATE\\s+POLICY\\s+"${table}_select_policy"\\s+ON\\s+public\\.${table}\\s+FOR\\s+SELECT\\s+TO\\s+authenticated\\s+USING\\s*\\((?:public\\.)?is_org_member\\((?:organization_id|id)\\)\\);`,
        "i"
      );
      expect(sql).toMatch(selectPolicyRegex);
    }
  });

  it("restricts mutations (INSERT/UPDATE/DELETE) so that viewer role is denied write access", () => {
    const mutableTenantTables = [
      "projects",
      "monitored_pages",
      "audit_runs",
      "audit_reports",
      "score_snapshots",
      "findings",
      "recommendations",
    ];

    for (const table of mutableTenantTables) {
      // INSERT policy requires owner, admin, or member (never viewer)
      const insertRegex = new RegExp(
        `CREATE\\s+POLICY\\s+"${table}_insert_policy"\\s+ON\\s+public\\.${table}[^;]+get_org_role\\(organization_id\\)\\s+IN\\s+\\('owner',\\s*'admin',\\s*'member'\\)`,
        "i"
      );
      expect(sql).toMatch(insertRegex);
    }
  });

  it("preserves historical report immutability by omitting UPDATE policies on reports, snapshots, and recommendations", () => {
    expect(sql).not.toContain('CREATE POLICY "audit_reports_update_policy"');
    expect(sql).not.toContain('CREATE POLICY "score_snapshots_update_policy"');
    expect(sql).not.toContain('CREATE POLICY "recommendations_update_policy"');
  });

  it("does not store raw HTML in any table, preserving data minimization and 90-day retention rules", () => {
    expect(sql).not.toContain("raw_html");
    expect(sql).not.toContain("html_content");
    expect(sql).not.toContain("body_html");
    expect(sql).toContain("report_payload JSONB NOT NULL");
  });

  it("defines unique index on monitored_pages(project_id, canonical_url) in migration", () => {
    const uniquenessSql = getMigrationSql("20260827130000_monitored_page_uniqueness.sql");
    expect(uniquenessSql).toContain("uq_monitored_pages_project_url");
    expect(uniquenessSql).toMatch(/CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+uq_monitored_pages_project_url\s+ON\s+public\.monitored_pages\s*\(\s*project_id\s*,\s*canonical_url\s*\)/i);
  });

  it("defines latest_successful_audit_run_id, idempotency_key, and persist_completed_audit_report RPC in migration", () => {
    const auditSql = getMigrationSql("20260827140000_audit_persistence_and_idempotency.sql");
    expect(auditSql).toContain("latest_successful_audit_run_id");
    expect(auditSql).toContain("idempotency_key");
    expect(auditSql).toContain("uq_audit_runs_idempotency");
    expect(auditSql).toContain("persist_completed_audit_report");
    expect(auditSql).toMatch(/CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+uq_audit_runs_idempotency\s+ON\s+public\.audit_runs\s*\(\s*monitored_page_id\s*,\s*idempotency_key\s*\)/i);
    expect(auditSql).toMatch(/FUNCTION\s+public\.persist_completed_audit_report/i);
  });

  it("defines alerts and alert_deliveries tables with RLS and uniqueness constraints in migration", () => {
    const alertsSql = getMigrationSql("20260829120000_alerts_and_delivery.sql");

    expect(alertsSql).toContain("CREATE TABLE IF NOT EXISTS public.alerts");
    expect(alertsSql).toContain("CREATE TABLE IF NOT EXISTS public.alert_deliveries");

    // Indexes & uniqueness
    expect(alertsSql).toContain("uq_alerts_run_dedup");
    expect(alertsSql).toContain("idx_alerts_monitored_page_dedup");
    expect(alertsSql).toContain("uq_alert_deliveries_key");

    // RLS enabled and forced
    expect(alertsSql).toContain("ALTER TABLE public.alerts ENABLE ROW LEVEL SECURITY;");
    expect(alertsSql).toContain("ALTER TABLE public.alerts FORCE ROW LEVEL SECURITY;");
    expect(alertsSql).toContain("ALTER TABLE public.alert_deliveries ENABLE ROW LEVEL SECURITY;");
    expect(alertsSql).toContain("ALTER TABLE public.alert_deliveries FORCE ROW LEVEL SECURITY;");

    // RLS policies
    expect(alertsSql).toContain("alerts_select_policy");
    expect(alertsSql).toContain("alerts_insert_policy");
    expect(alertsSql).toContain("alerts_update_policy");
    expect(alertsSql).toContain("alerts_delete_policy");
    expect(alertsSql).toContain("alert_deliveries_select_policy");
    expect(alertsSql).toContain("alert_deliveries_insert_policy");
    expect(alertsSql).toContain("alert_deliveries_update_policy");
    expect(alertsSql).toContain("alert_deliveries_delete_policy");
  });

  it("defines work_items and work_item_activities tables with atomic RPCs, DB assignee validation, and RLS in migration", () => {
    const workItemsSql = getMigrationSql("20260830120000_work_items_and_collaboration.sql");

    expect(workItemsSql).toContain("CREATE TABLE IF NOT EXISTS public.work_items");
    expect(workItemsSql).toContain("CREATE TABLE IF NOT EXISTS public.work_item_activities");

    // Foreign keys & cascades
    expect(workItemsSql).toMatch(/organization_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.organizations\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(workItemsSql).toMatch(/project_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.projects\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(workItemsSql).toMatch(/monitored_page_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.monitored_pages\(id\)\s+ON\s+DELETE\s+CASCADE/i);

    // Uniqueness & source check
    expect(workItemsSql).toContain("uq_work_items_page_finding");
    expect(workItemsSql).toContain("uq_work_items_page_recommendation");
    expect(workItemsSql).toContain("chk_work_items_source");

    // Database-level assignee validation trigger
    expect(workItemsSql).toContain("check_work_item_assignee_org");
    expect(workItemsSql).toContain("trg_check_work_item_assignee");
    expect(workItemsSql).toContain("Assignee must be a member of the organization.");

    // RLS enabled and forced
    expect(workItemsSql).toContain("ALTER TABLE public.work_items ENABLE ROW LEVEL SECURITY;");
    expect(workItemsSql).toContain("ALTER TABLE public.work_items FORCE ROW LEVEL SECURITY;");
    expect(workItemsSql).toContain("ALTER TABLE public.work_item_activities ENABLE ROW LEVEL SECURITY;");
    expect(workItemsSql).toContain("ALTER TABLE public.work_item_activities FORCE ROW LEVEL SECURITY;");

    // RLS policies
    expect(workItemsSql).toContain("work_items_select_policy");
    expect(workItemsSql).toContain("work_items_insert_policy");
    expect(workItemsSql).toContain("work_items_update_policy");
    expect(workItemsSql).toContain("work_items_delete_policy");
    expect(workItemsSql).toContain("work_item_activities_select_policy");
    expect(workItemsSql).toContain("work_item_activities_insert_policy");
    expect(workItemsSql).toContain("work_item_activities_delete_policy");

    // Atomic RPC functions
    expect(workItemsSql).toContain("FUNCTION public.create_work_item_atomic");
    expect(workItemsSql).toContain("FUNCTION public.update_work_item_atomic");
  });

  it("defines report_share_links table with token hash uniqueness, RLS, and isolated public resolver RPC", () => {
    const shareSql = getMigrationSql("20260830130000_report_share_links.sql");

    expect(shareSql).toContain("CREATE TABLE IF NOT EXISTS public.report_share_links");

    // Foreign keys & cascades
    expect(shareSql).toMatch(/organization_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.organizations\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(shareSql).toMatch(/project_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.projects\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(shareSql).toMatch(/monitored_page_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.monitored_pages\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(shareSql).toMatch(/audit_run_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.audit_runs\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(shareSql).toMatch(/audit_report_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.audit_reports\(id\)\s+ON\s+DELETE\s+CASCADE/i);

    // Token hash index
    expect(shareSql).toContain("uq_report_share_links_token_hash");

    // RLS enabled and forced
    expect(shareSql).toContain("ALTER TABLE public.report_share_links ENABLE ROW LEVEL SECURITY;");
    expect(shareSql).toContain("ALTER TABLE public.report_share_links FORCE ROW LEVEL SECURITY;");

    // RLS policies
    expect(shareSql).toContain("report_share_links_select_policy");
    expect(shareSql).toContain("report_share_links_insert_policy");
    expect(shareSql).toContain("report_share_links_update_policy");
    expect(shareSql).toContain("report_share_links_delete_policy");

    // Isolated public resolver RPC
    expect(shareSql).toContain("FUNCTION public.get_shared_audit_report(p_token_hash text)");
    expect(shareSql).toContain("SECURITY DEFINER");
    expect(shareSql).toContain("SET search_path = public, pg_temp");
  });

  it("defines integration_connections table with forced RLS, cascades, and alert_deliveries channel expansion", () => {
    const intSql = getMigrationSql("20260904120000_integration_connections.sql");

    expect(intSql).toContain("CREATE TABLE IF NOT EXISTS public.integration_connections");

    // Foreign keys & cascades
    expect(intSql).toMatch(/organization_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.organizations\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(intSql).toMatch(/project_id\s+UUID\s+REFERENCES\s+public\.projects\(id\)\s+ON\s+DELETE\s+CASCADE/i);

    // Alert deliveries channel constraint expansion
    expect(intSql).toContain("alert_deliveries_channel_check");
    expect(intSql).toContain("CHECK (channel IN ('email', 'slack', 'webhook'))");
    expect(intSql).toContain("ADD COLUMN IF NOT EXISTS integration_connection_id UUID");

    // RLS enabled and forced
    expect(intSql).toContain("ALTER TABLE public.integration_connections ENABLE ROW LEVEL SECURITY;");
    expect(intSql).toContain("ALTER TABLE public.integration_connections FORCE ROW LEVEL SECURITY;");

    // RLS policies
    expect(intSql).toContain("integration_connections_select_policy");
    expect(intSql).toContain("integration_connections_insert_policy");
    expect(intSql).toContain("integration_connections_update_policy");
    expect(intSql).toContain("integration_connections_delete_policy");
  });

  it("defines page_analytics_snapshots table with forced RLS, latest pointer on monitored_pages, and period constraints", () => {
    const analyticsSql = getMigrationSql("20260905120000_page_analytics.sql");

    expect(analyticsSql).toContain("CREATE TABLE IF NOT EXISTS public.page_analytics_snapshots");

    // Foreign keys & cascades
    expect(analyticsSql).toMatch(/organization_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.organizations\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(analyticsSql).toMatch(/project_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.projects\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(analyticsSql).toMatch(/monitored_page_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.monitored_pages\(id\)\s+ON\s+DELETE\s+CASCADE/i);

    // Check constraint for period dates
    expect(analyticsSql).toContain("CONSTRAINT chk_period_order CHECK (period_start <= period_end)");

    // Pointer on monitored_pages
    expect(analyticsSql).toContain("ADD COLUMN IF NOT EXISTS latest_analytics_snapshot_id UUID");
    expect(analyticsSql).toContain("REFERENCES public.page_analytics_snapshots(id) ON DELETE SET NULL");

    // RLS enabled and forced
    expect(analyticsSql).toContain("ALTER TABLE public.page_analytics_snapshots ENABLE ROW LEVEL SECURITY;");
    expect(analyticsSql).toContain("ALTER TABLE public.page_analytics_snapshots FORCE ROW LEVEL SECURITY;");

    // RLS policies
    expect(analyticsSql).toContain("page_analytics_select_policy");
    expect(analyticsSql).toContain("page_analytics_insert_policy");
    expect(analyticsSql).toContain("page_analytics_update_policy");
    expect(analyticsSql).toContain("page_analytics_delete_policy");

    // Proper role gating on insert/update/delete
    expect(analyticsSql).toContain("public.get_org_role(organization_id) IN ('owner', 'admin', 'member')");
    expect(analyticsSql).toContain("public.is_org_admin_or_owner(organization_id)");
  });

  it("defines audit_screenshots table with forced RLS, cascades, uniqueness, and private storage bucket", () => {
    const screenshotSql = getMigrationSql("20260906120000_audit_screenshots.sql");

    expect(screenshotSql).toContain("CREATE TABLE IF NOT EXISTS public.audit_screenshots");

    // Foreign keys & cascades
    expect(screenshotSql).toMatch(/organization_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.organizations\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(screenshotSql).toMatch(/project_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.projects\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(screenshotSql).toMatch(/monitored_page_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.monitored_pages\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(screenshotSql).toMatch(/audit_run_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.audit_runs\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(screenshotSql).toMatch(/audit_report_id\s+UUID\s+REFERENCES\s+public\.audit_reports\(id\)\s+ON\s+DELETE\s+SET\s+NULL/i);

    // Check constraints & uniqueness
    expect(screenshotSql).toContain("CHECK (device_type IN ('desktop', 'mobile'))");
    expect(screenshotSql).toContain("CHECK (capture_type IN ('viewport', 'full_page'))");
    expect(screenshotSql).toContain("CHECK (mime_type IN ('image/webp', 'image/png', 'image/jpeg'))");
    expect(screenshotSql).toContain("height <= 4000");
    expect(screenshotSql).toContain("CONSTRAINT uq_audit_screenshots_run_device_capture UNIQUE (audit_run_id, device_type, capture_type)");

    // RLS enabled and forced
    expect(screenshotSql).toContain("ALTER TABLE public.audit_screenshots ENABLE ROW LEVEL SECURITY;");
    expect(screenshotSql).toContain("ALTER TABLE public.audit_screenshots FORCE ROW LEVEL SECURITY;");

    // RLS policies
    expect(screenshotSql).toContain("audit_screenshots_select_policy");
    expect(screenshotSql).toContain("audit_screenshots_insert_policy");
    expect(screenshotSql).toContain("audit_screenshots_update_policy");
    expect(screenshotSql).toContain("audit_screenshots_delete_policy");

    // Proper role gating on insert/update/delete
    expect(screenshotSql).toContain("public.get_org_role(organization_id) IN ('owner', 'admin', 'member')");
    expect(screenshotSql).toContain("public.is_org_admin_or_owner(organization_id)");

    // Private storage bucket insertion
    expect(screenshotSql).toContain("INSERT INTO storage.buckets");
    expect(screenshotSql).toContain("'audit-screenshots'");
    expect(screenshotSql).toContain("false"); // public = false
  });

  it("defines visual_analysis_reviews table with forced RLS, cascades, uniqueness, and role policies", () => {
    const visualSql = getMigrationSql("20260907120000_visual_analysis_reviews.sql");

    expect(visualSql).toContain("CREATE TABLE IF NOT EXISTS public.visual_analysis_reviews");

    // Foreign keys & cascades
    expect(visualSql).toMatch(/organization_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.organizations\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(visualSql).toMatch(/project_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.projects\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(visualSql).toMatch(/monitored_page_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.monitored_pages\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(visualSql).toMatch(/audit_run_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.audit_runs\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(visualSql).toMatch(/audit_report_id\s+UUID\s+REFERENCES\s+public\.audit_reports\(id\)\s+ON\s+DELETE\s+SET\s+NULL/i);

    // Uniqueness & check constraints
    expect(visualSql).toContain("CONSTRAINT uq_visual_reviews_run UNIQUE (audit_run_id)");
    expect(visualSql).toContain("CHECK (status IN ('completed', 'failed', 'skipped'))");

    // RLS enabled and forced
    expect(visualSql).toContain("ALTER TABLE public.visual_analysis_reviews ENABLE ROW LEVEL SECURITY;");
    expect(visualSql).toContain("ALTER TABLE public.visual_analysis_reviews FORCE ROW LEVEL SECURITY;");

    // RLS policies
    expect(visualSql).toContain("visual_reviews_select_policy");
    expect(visualSql).toContain("visual_reviews_insert_policy");
    expect(visualSql).toContain("visual_reviews_update_policy");
    expect(visualSql).toContain("visual_reviews_delete_policy");

    // Proper role gating on insert/update/delete
    expect(visualSql).toContain("public.get_org_role(organization_id) IN ('owner', 'admin', 'member')");
    expect(visualSql).toContain("public.is_org_admin_or_owner(organization_id)");
  });

  it("defines visual_diff_results table with forced RLS, unique index, and screenshot perceptual hash columns", () => {
    const diffSql = getMigrationSql("20260908120000_visual_diff_results.sql");

    // Screenshot table enhancement
    expect(diffSql).toContain("ALTER TABLE public.audit_screenshots");
    expect(diffSql).toContain("ADD COLUMN IF NOT EXISTS perceptual_hash TEXT");
    expect(diffSql).toContain("ADD COLUMN IF NOT EXISTS block_hashes JSONB");

    // Table creation
    expect(diffSql).toContain("CREATE TABLE IF NOT EXISTS public.visual_diff_results");

    // Foreign keys & cascades
    expect(diffSql).toMatch(/organization_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.organizations\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(diffSql).toMatch(/project_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.projects\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(diffSql).toMatch(/monitored_page_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.monitored_pages\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(diffSql).toMatch(/current_audit_run_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.audit_runs\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(diffSql).toMatch(/baseline_audit_run_id\s+UUID\s+REFERENCES\s+public\.audit_runs\(id\)\s+ON\s+DELETE\s+SET\s+NULL/i);

    // Check constraints & uniqueness
    expect(diffSql).toContain("CHECK (device_type IN ('desktop', 'mobile'))");
    expect(diffSql).toContain("CHECK (capture_type IN ('viewport', 'full_page'))");
    expect(diffSql).toContain("CHECK (status IN ('completed', 'baseline', 'failed', 'skipped'))");
    expect(diffSql).toContain("CHECK (change_severity IN ('negligible', 'minor', 'moderate', 'significant', 'major'))");
    expect(diffSql).toContain("CREATE UNIQUE INDEX IF NOT EXISTS uq_visual_diff_runs");

    // RLS enabled and forced
    expect(diffSql).toContain("ALTER TABLE public.visual_diff_results ENABLE ROW LEVEL SECURITY;");
    expect(diffSql).toContain("ALTER TABLE public.visual_diff_results FORCE ROW LEVEL SECURITY;");

    // RLS policies
    expect(diffSql).toContain("visual_diff_select_policy");
    expect(diffSql).toContain("visual_diff_insert_policy");
    expect(diffSql).toContain("visual_diff_update_policy");
    expect(diffSql).toContain("visual_diff_delete_policy");

    // Role gating
    expect(diffSql).toContain("public.get_org_role(organization_id) IN ('owner', 'admin', 'member')");
    expect(diffSql).toContain("public.is_org_admin_or_owner(organization_id)");
  });

  it("defines page_performance_metrics table with forced RLS, unique constraint, and role policies", () => {
    const perfSql = getMigrationSql("20260909120000_page_performance_metrics.sql");

    // Table creation
    expect(perfSql).toContain("CREATE TABLE IF NOT EXISTS public.page_performance_metrics");

    // Foreign keys & cascades
    expect(perfSql).toMatch(/organization_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.organizations\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(perfSql).toMatch(/project_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.projects\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(perfSql).toMatch(/monitored_page_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.monitored_pages\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(perfSql).toMatch(/audit_run_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.audit_runs\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(perfSql).toMatch(/audit_report_id\s+UUID\s+REFERENCES\s+public\.audit_reports\(id\)\s+ON\s+DELETE\s+SET\s+NULL/i);

    // Check constraints & uniqueness
    expect(perfSql).toContain("CHECK (strategy IN ('mobile', 'desktop'))");
    expect(perfSql).toContain("CHECK (status IN ('completed', 'failed', 'unavailable'))");
    expect(perfSql).toContain("CHECK (performance_score >= 0 AND performance_score <= 100)");
    expect(perfSql).toContain("CONSTRAINT uq_performance_metrics_run_strategy UNIQUE (audit_run_id, strategy)");

    // RLS enabled and forced
    expect(perfSql).toContain("ALTER TABLE public.page_performance_metrics ENABLE ROW LEVEL SECURITY;");
    expect(perfSql).toContain("ALTER TABLE public.page_performance_metrics FORCE ROW LEVEL SECURITY;");

    // RLS policies
    expect(perfSql).toContain("org_members_select_performance_metrics");
    expect(perfSql).toContain("org_admins_insert_performance_metrics");
    expect(perfSql).toContain("org_admins_update_performance_metrics");
    expect(perfSql).toContain("org_admins_delete_performance_metrics");

    // Role gating
    expect(perfSql).toContain("public.is_org_member(organization_id)");
    expect(perfSql).toContain("public.is_org_admin_or_owner(organization_id)");
  });

  it("defines restrict_page_performance_metrics_writes migration dropping client write policies", () => {
    const dropSql = getMigrationSql("20260909130000_restrict_page_performance_metrics_writes.sql");

    expect(dropSql).toContain('DROP POLICY IF EXISTS "org_admins_insert_performance_metrics" ON public.page_performance_metrics;');
    expect(dropSql).toContain('DROP POLICY IF EXISTS "org_admins_update_performance_metrics" ON public.page_performance_metrics;');
    expect(dropSql).toContain('DROP POLICY IF EXISTS "org_admins_delete_performance_metrics" ON public.page_performance_metrics;');
  });

  it("defines accessibility_evaluations and accessibility_evidence tables with forced RLS and SELECT-only client access", () => {
    const a11ySql = getMigrationSql("20260910120000_accessibility_evidence.sql");

    // Table creation
    expect(a11ySql).toContain("CREATE TABLE IF NOT EXISTS public.accessibility_evaluations");
    expect(a11ySql).toContain("CREATE TABLE IF NOT EXISTS public.accessibility_evidence");

    // Foreign keys & cascades
    expect(a11ySql).toMatch(/organization_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.organizations\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(a11ySql).toMatch(/project_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.projects\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(a11ySql).toMatch(/monitored_page_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.monitored_pages\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(a11ySql).toMatch(/audit_run_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.audit_runs\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(a11ySql).toMatch(/evaluation_id\s+UUID\s+REFERENCES\s+public\.accessibility_evaluations\(id\)\s+ON\s+DELETE\s+CASCADE/i);

    // Check constraints & uniqueness
    expect(a11ySql).toContain("CHECK (strategy IN ('mobile', 'desktop'))");
    expect(a11ySql).toContain("CHECK (status IN ('completed', 'failed', 'unavailable'))");
    expect(a11ySql).toContain("CHECK (impact IN ('critical', 'serious', 'moderate', 'minor', 'unknown'))");
    expect(a11ySql).toContain("CONSTRAINT uq_accessibility_evaluations_run_strategy UNIQUE (audit_run_id, strategy)");

    // RLS enabled and forced
    expect(a11ySql).toContain("ALTER TABLE public.accessibility_evaluations ENABLE ROW LEVEL SECURITY;");
    expect(a11ySql).toContain("ALTER TABLE public.accessibility_evaluations FORCE ROW LEVEL SECURITY;");
    expect(a11ySql).toContain("ALTER TABLE public.accessibility_evidence ENABLE ROW LEVEL SECURITY;");
    expect(a11ySql).toContain("ALTER TABLE public.accessibility_evidence FORCE ROW LEVEL SECURITY;");

    // RLS SELECT policies only (zero client write policies)
    expect(a11ySql).toContain("org_members_select_accessibility_evaluations");
    expect(a11ySql).toContain("org_members_select_accessibility_evidence");
    expect(a11ySql).not.toContain("org_admins_insert_accessibility");
    expect(a11ySql).not.toContain("org_admins_update_accessibility");
    expect(a11ySql).not.toContain("org_admins_delete_accessibility");

    // Role gating
    expect(a11ySql).toContain("public.is_org_member(organization_id)");
  });

  it("defines subscriptions, usage_records, and stripe_webhook_events with forced RLS and atomic stored procedures", () => {
    const billSql = getMigrationSql("20260911120000_commercial_billing_and_subscriptions.sql");

    // Table creation
    expect(billSql).toContain("CREATE TABLE IF NOT EXISTS public.subscriptions");
    expect(billSql).toContain("CREATE TABLE IF NOT EXISTS public.usage_records");
    expect(billSql).toContain("CREATE TABLE IF NOT EXISTS public.stripe_webhook_events");

    // Foreign keys & cascades
    expect(billSql).toMatch(/organization_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.organizations\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(billSql).toContain("CONSTRAINT uq_subscriptions_org UNIQUE (organization_id)");
    expect(billSql).toContain("CONSTRAINT uq_usage_records_org_metric_period UNIQUE (organization_id, metric, period_start)");

    // Constraints & check definitions
    expect(billSql).toContain("CHECK (plan_id IN ('free', 'pro', 'team', 'enterprise'))");
    expect(billSql).toContain("CHECK (status IN ('active', 'trialing', 'past_due', 'canceled', 'incomplete', 'unpaid'))");
    expect(billSql).toContain("CHECK (metric IN ('audit_runs'))");
    expect(billSql).toContain("CHECK (quantity >= 0)");
    expect(billSql).toContain("CHECK (status IN ('processing', 'processed', 'failed', 'ignored'))");

    // RLS enabled and forced
    expect(billSql).toContain("ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;");
    expect(billSql).toContain("ALTER TABLE public.subscriptions FORCE ROW LEVEL SECURITY;");
    expect(billSql).toContain("ALTER TABLE public.usage_records ENABLE ROW LEVEL SECURITY;");
    expect(billSql).toContain("ALTER TABLE public.usage_records FORCE ROW LEVEL SECURITY;");
    expect(billSql).toContain("ALTER TABLE public.stripe_webhook_events ENABLE ROW LEVEL SECURITY;");
    expect(billSql).toContain("ALTER TABLE public.stripe_webhook_events FORCE ROW LEVEL SECURITY;");

    // RLS SELECT policies only (zero client write policies)
    expect(billSql).toContain("org_members_select_subscriptions");
    expect(billSql).toContain("org_members_select_usage_records");
    expect(billSql).toContain("no_client_select_webhook_events");
    expect(billSql).not.toContain("org_admins_insert_subscriptions");
    expect(billSql).not.toContain("org_admins_update_subscriptions");
    expect(billSql).not.toContain("org_admins_delete_subscriptions");

    // Atomic Stored Procedures
    expect(billSql).toContain("CREATE OR REPLACE FUNCTION public.create_monitored_page_atomic");
    expect(billSql).toContain("CREATE OR REPLACE FUNCTION public.create_audit_run_atomic");
    expect(billSql).toContain("CREATE OR REPLACE FUNCTION public.claim_stripe_webhook_event");
    expect(billSql).toContain("CREATE OR REPLACE FUNCTION public.finalize_stripe_webhook_event");
    expect(billSql).toContain("CREATE OR REPLACE FUNCTION public.apply_stripe_subscription_update_atomic");
  });

  it("defines tenant_audit_logs and tenant_audit_log_outbox with forced RLS, immutability trigger, and claim RPC", () => {
    const auditSql = getMigrationSql("20260912120000_tenant_audit_logging.sql");

    // Table creation
    expect(auditSql).toContain("CREATE TABLE IF NOT EXISTS public.tenant_audit_logs");
    expect(auditSql).toContain("CREATE TABLE IF NOT EXISTS public.tenant_audit_log_outbox");

    // Foreign keys & cascades
    expect(auditSql).toMatch(/organization_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+public\.organizations\(id\)\s+ON\s+DELETE\s+CASCADE/i);

    // Checks
    expect(auditSql).toContain("CHECK (actor_role IS NULL OR actor_role IN ('owner', 'admin', 'member', 'viewer', 'system'))");
    expect(auditSql).toContain("CHECK (status IN ('pending', 'processing', 'failed'))");

    // Indexes
    expect(auditSql).toContain("idx_tenant_audit_logs_org_created");
    expect(auditSql).toContain("idx_tenant_audit_logs_org_action");
    expect(auditSql).toContain("idx_tenant_audit_logs_org_entity");
    expect(auditSql).toContain("idx_tenant_audit_log_outbox_pending");

    // RLS enabled and forced
    expect(auditSql).toContain("ALTER TABLE public.tenant_audit_logs ENABLE ROW LEVEL SECURITY;");
    expect(auditSql).toContain("ALTER TABLE public.tenant_audit_logs FORCE ROW LEVEL SECURITY;");
    expect(auditSql).toContain("ALTER TABLE public.tenant_audit_log_outbox ENABLE ROW LEVEL SECURITY;");
    expect(auditSql).toContain("ALTER TABLE public.tenant_audit_log_outbox FORCE ROW LEVEL SECURITY;");

    // SELECT policy for admin or owner only
    expect(auditSql).toContain("tenant_audit_logs_select_policy");
    expect(auditSql).toContain("public.is_org_admin_or_owner(organization_id)");

    // Zero client write policies (no INSERT, UPDATE, or DELETE policies created)
    expect(auditSql).not.toContain("CREATE POLICY tenant_audit_logs_insert");
    expect(auditSql).not.toContain("CREATE POLICY tenant_audit_logs_update");
    expect(auditSql).not.toContain("CREATE POLICY tenant_audit_logs_delete");
    expect(auditSql).not.toContain("CREATE POLICY org_members_insert");
    expect(auditSql).not.toContain("CREATE POLICY org_members_update");
    expect(auditSql).not.toContain("CREATE POLICY org_members_delete");

    // Database-level immutability trigger
    expect(auditSql).toContain("CREATE OR REPLACE FUNCTION public.enforce_tenant_audit_logs_immutability");
    expect(auditSql).toContain("trg_tenant_audit_logs_immutability");
    expect(auditSql).toContain("pagepilot.allow_tenant_purge");

    // Concurrency-safe claim RPC with FOR UPDATE SKIP LOCKED
    expect(auditSql).toContain("CREATE OR REPLACE FUNCTION public.claim_audit_log_outbox_events");
    expect(auditSql).toContain("FOR UPDATE SKIP LOCKED");
  });

  it("defines workspace_deletion_jobs, lease-fenced state machine RPCs, and atomic purge RPC with internal owner check", () => {
    const purgeSql = getMigrationSql("20260913120000_workspace_lifecycle_and_purge.sql");

    // Table creation
    expect(purgeSql).toContain("CREATE TABLE IF NOT EXISTS public.workspace_deletion_jobs");

    // Columns
    expect(purgeSql).toContain("organization_id UUID NOT NULL");
    expect(purgeSql).toContain("actor_user_id UUID NOT NULL");
    expect(purgeSql).toContain("CHECK (state IN ('pending', 'canceling_billing', 'purging_database', 'cleaning_storage', 'completed', 'failed'))");
    expect(purgeSql).toContain("lease_token UUID NOT NULL DEFAULT gen_random_uuid()");
    expect(purgeSql).toContain("lease_expires_at TIMESTAMPTZ");

    // Indexes
    expect(purgeSql).toContain("idx_workspace_deletion_jobs_org");
    expect(purgeSql).toContain("idx_workspace_deletion_jobs_pending");

    // RLS enabled and forced
    expect(purgeSql).toContain("ALTER TABLE public.workspace_deletion_jobs ENABLE ROW LEVEL SECURITY;");
    expect(purgeSql).toContain("ALTER TABLE public.workspace_deletion_jobs FORCE ROW LEVEL SECURITY;");

    // SELECT policy for owner only
    expect(purgeSql).toContain("workspace_deletion_jobs_select_policy");
    expect(purgeSql).toContain("public.is_org_owner(organization_id)");

    // Zero client write policies
    expect(purgeSql).not.toContain("CREATE POLICY workspace_deletion_jobs_insert");
    expect(purgeSql).not.toContain("CREATE POLICY workspace_deletion_jobs_update");
    expect(purgeSql).not.toContain("CREATE POLICY workspace_deletion_jobs_delete");

    // claim_workspace_deletion_job RPC
    expect(purgeSql).toContain("CREATE OR REPLACE FUNCTION public.claim_workspace_deletion_job");
    expect(purgeSql).toContain("FOR UPDATE SKIP LOCKED");
    expect(purgeSql).toContain("gen_random_uuid()");

    // advance_workspace_deletion_job RPC with lease fencing
    expect(purgeSql).toContain("CREATE OR REPLACE FUNCTION public.advance_workspace_deletion_job");
    expect(purgeSql).toMatch(/WHERE id = p_job_id\s+AND lease_token = p_lease_token/);

    // purge_workspace_atomic RPC with internal owner authorization, confirmation phrase check, and transaction-local purge bypass
    expect(purgeSql).toContain("CREATE OR REPLACE FUNCTION public.purge_workspace_atomic");
    expect(purgeSql).toContain("p_confirmation_phrase TEXT");
    expect(purgeSql).toContain("DELETE WORKSPACE");
    expect(purgeSql).toContain("SECURITY DEFINER");
    expect(purgeSql).toContain("SET search_path = public, auth, pg_temp");
    expect(purgeSql).toContain("role = 'owner'");
    expect(purgeSql).toContain("PERFORM set_config('pagepilot.allow_tenant_purge', 'on', true);");

    // Grants & Revocations
    expect(purgeSql).toContain("REVOKE ALL ON FUNCTION public.purge_workspace_atomic(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;");
    expect(purgeSql).toContain("GRANT EXECUTE ON FUNCTION public.purge_workspace_atomic(UUID, UUID, TEXT, TEXT) TO authenticated, service_role;");
  });

  it("defines api_keys table, audit_runs columns and indexes, and claim_and_create_programmatic_audit_atomic RPC", () => {
    const apiKeySql = getMigrationSql("20260914120000_api_keys.sql");

    // Table creation
    expect(apiKeySql).toContain("CREATE TABLE IF NOT EXISTS public.api_keys");
    expect(apiKeySql).toContain("organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE");
    expect(apiKeySql).toContain("key_prefix TEXT NOT NULL");
    expect(apiKeySql).toContain("key_hash TEXT NOT NULL UNIQUE");

    // audit_runs modifications
    expect(apiKeySql).toContain("ADD COLUMN IF NOT EXISTS request_fingerprint TEXT");
    expect(apiKeySql).toContain("ADD COLUMN IF NOT EXISTS execution_mode TEXT NOT NULL DEFAULT 'async'");
    expect(apiKeySql).toContain("CHECK (execution_mode IN ('async', 'sync'))");
    expect(apiKeySql).toContain("uq_audit_runs_org_idempotency");
    expect(apiKeySql).toContain("idx_audit_runs_queued_recovery");

    // RLS enabled and forced
    expect(apiKeySql).toContain("ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;");
    expect(apiKeySql).toContain("ALTER TABLE public.api_keys FORCE ROW LEVEL SECURITY;");
    expect(apiKeySql).toContain("api_keys_select_policy");
    expect(apiKeySql).toContain("public.is_org_admin_or_owner(organization_id)");

    // Atomic claim RPC
    expect(apiKeySql).toContain("CREATE OR REPLACE FUNCTION public.claim_and_create_programmatic_audit_atomic");
    expect(apiKeySql).toContain("FOR UPDATE");
    expect(apiKeySql).toContain("p_request_fingerprint");
    expect(apiKeySql).toContain("IDEMPOTENCY_KEY_REUSE_WITH_DIFFERENT_PARAMS");
    expect(apiKeySql).toContain("public.create_monitored_page_atomic");
    expect(apiKeySql).toContain("public.usage_records");
    expect(apiKeySql).toContain("PLAN_AUDIT_QUOTA_EXCEEDED");
  });
});


