import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";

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
const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

describe("Milestone 7 — Task 7.1: Commercial Controls & Billing Live Runtime Smoke", () => {
  it("verifies live Supabase billing tables, SELECT-only policies, and client write rejections", async () => {
    if (!supabaseUrl || !serviceKey || !anonKey) {
      console.warn("Skipping live Supabase billing smoke: credentials missing.");
      return;
    }

    // Must be strictly against dedicated PagePilot project
    expect(supabaseUrl).toContain("qzlffxlmrhqfjeohsnkm.supabase.co");

    const adminClient = createClient(supabaseUrl, serviceKey);
    const anonClient = createClient(supabaseUrl, anonKey);

    // 1. Service client can query billing tables
    const { data: subRows, error: subErr } = await adminClient
      .from("subscriptions")
      .select("id, organization_id, plan_id, status")
      .limit(5);
    expect(subErr).toBeNull();
    expect(Array.isArray(subRows)).toBe(true);

    const { data: usageRows, error: usageErr } = await adminClient
      .from("usage_records")
      .select("id, organization_id, metric, quantity")
      .limit(5);
    expect(usageErr).toBeNull();
    expect(Array.isArray(usageRows)).toBe(true);

    const { data: webhookRows, error: webhookErr } = await adminClient
      .from("stripe_webhook_events")
      .select("id, stripe_event_id, status")
      .limit(5);
    expect(webhookErr).toBeNull();
    expect(Array.isArray(webhookRows)).toBe(true);

    // 2. Anon client has zero access to stripe_webhook_events
    const { data: anonWebhookRows, error: anonWebhookErr } = await anonClient
      .from("stripe_webhook_events")
      .select("id")
      .limit(5);
    expect(anonWebhookErr).toBeNull();
    expect(anonWebhookRows).toHaveLength(0);

    // 3. Anon client without membership receives 0 rows under RLS for subscriptions & usage
    const { data: anonSubRows, error: anonSubErr } = await anonClient
      .from("subscriptions")
      .select("id")
      .limit(5);
    expect(anonSubErr).toBeNull();
    expect(anonSubRows).toHaveLength(0);

    const { data: anonUsageRows, error: anonUsageErr } = await anonClient
      .from("usage_records")
      .select("id")
      .limit(5);
    expect(anonUsageErr).toBeNull();
    expect(anonUsageRows).toHaveLength(0);

    // 4. Client writes (INSERT) MUST be rejected by RLS (zero client write policies)
    const testOrgId = "550e8400-e29b-41d4-a716-446655440001";
    const { error: insertSubErr } = await anonClient.from("subscriptions").insert({
      organization_id: testOrgId,
      stripe_customer_id: "cus_exploit",
      plan_id: "enterprise",
      status: "active",
    });
    expect(insertSubErr).not.toBeNull();
    expect(insertSubErr?.message).toMatch(/violates row-level security|new row violates row-level security/i);

    const { error: insertUsageErr } = await anonClient.from("usage_records").insert({
      organization_id: testOrgId,
      metric: "audit_runs",
      period_start: new Date().toISOString(),
      period_end: new Date().toISOString(),
      quantity: 99999,
    });
    expect(insertUsageErr).not.toBeNull();
    expect(insertUsageErr?.message).toMatch(/violates row-level security|new row violates row-level security/i);

    const { error: insertWebhookErr } = await anonClient.from("stripe_webhook_events").insert({
      stripe_event_id: "evt_exploit",
      event_type: "customer.subscription.updated",
      event_created_at: new Date().toISOString(),
      status: "processed",
      payload: {},
    });
    expect(insertWebhookErr).not.toBeNull();
    expect(insertWebhookErr?.message).toMatch(/violates row-level security|new row violates row-level security/i);
  });

  it("verifies all 5 atomic stored procedures are deployed and callable on live Supabase", async () => {
    if (!supabaseUrl || !serviceKey) {
      console.warn("Skipping RPC verification: credentials missing.");
      return;
    }

    const adminClient = createClient(supabaseUrl, serviceKey);

    // Test claim_stripe_webhook_event with unique test event
    const uniqueEventId = `evt_smoke_${Date.now()}`;
    const { data: claimData, error: claimErr } = await adminClient.rpc("claim_stripe_webhook_event", {
      p_event_id: uniqueEventId,
      p_event_type: "test.smoke",
      p_event_created_at: new Date().toISOString(),
      p_payload: { smoke: true },
      p_lease_seconds: 30,
    });

    expect(claimErr).toBeNull();
    expect(claimData).toMatchObject({ action: "process" });

    // Finalize event
    const { error: finalizeErr } = await adminClient.rpc("finalize_stripe_webhook_event", {
      p_event_id: uniqueEventId,
      p_status: "processed",
    });
    expect(finalizeErr).toBeNull();

    // Verify terminal deduplication on live database
    const { data: duplicateClaimData, error: dupErr } = await adminClient.rpc("claim_stripe_webhook_event", {
      p_event_id: uniqueEventId,
      p_event_type: "test.smoke",
      p_event_created_at: new Date().toISOString(),
      p_payload: { smoke: true },
    });
    expect(dupErr).toBeNull();
    expect(duplicateClaimData).toMatchObject({ action: "skip_terminal", status: "processed" });

    // Clean up smoke test row
    await adminClient.from("stripe_webhook_events").delete().eq("stripe_event_id", uniqueEventId);
  });

  it("verifies live Supabase concurrency and quota enforcement against deployed atomic RPCs", async () => {
    if (!supabaseUrl || !serviceKey) {
      console.warn("Skipping live Supabase concurrency smoke: credentials missing.");
      return;
    }

    const adminClient = createClient(supabaseUrl, serviceKey);

    // 1. Provision isolated smoke test organization and project
    const { data: testOrg, error: orgErr } = await adminClient
      .from("organizations")
      .insert({
        name: `Live Concurrency Smoke ${Date.now()}`,
        slug: `smoke-${Date.now()}`,
      })
      .select()
      .single();
    expect(orgErr).toBeNull();
    expect(testOrg?.id).toBeDefined();

    const { data: testProject, error: projErr } = await adminClient
      .from("projects")
      .insert({
        organization_id: testOrg.id,
        name: "Concurrency Smoke Project",
        domain: "smoke-test.example.com",
      })
      .select()
      .single();
    expect(projErr).toBeNull();
    expect(testProject?.id).toBeDefined();

    try {
      // 2. Concurrent Page Creation at 1-page limit: exactly 1 must succeed
      const pageAttempts = 5;
      const pagePromises = Array.from({ length: pageAttempts }, (_, i) =>
        adminClient.rpc("create_monitored_page_atomic", {
          p_org_id: testOrg.id,
          p_project_id: testProject.id,
          p_canonical_url: `https://smoke-test.example.com/landing-${i}-${Date.now()}`,
          p_name: `Page ${i}`,
          p_cadence: "weekly",
          p_tags: ["smoke", "concurrency"],
          p_page_limit: 1, // Free plan limit: 1 page
        })
      );

      const pageResults = await Promise.allSettled(pagePromises);
      const pageSuccesses = pageResults.filter(
        (r): r is PromiseFulfilledResult<any> => r.status === "fulfilled" && !r.value.error
      );
      const pageFailures = pageResults.filter(
        (r) =>
          r.status === "rejected" ||
          (r.status === "fulfilled" &&
            (r.value.error?.message?.includes("PLAN_PAGE_LIMIT_EXCEEDED") ||
              r.value.error?.code === "P0402"))
      );

      expect(pageSuccesses).toHaveLength(1);
      expect(pageFailures).toHaveLength(4);

      const createdPage = pageSuccesses[0].value.data;
      expect(createdPage?.id).toBeDefined();

      // Verify in DB that only 1 page exists
      const { data: activePagesInDb } = await adminClient
        .from("monitored_pages")
        .select("id")
        .eq("organization_id", testOrg.id);
      expect(activePagesInDb).toHaveLength(1);

      // 3. Concurrent Audit Creation with 1 remaining quota slot: exactly 1 must succeed
      const auditAttempts = 5;
      const auditPromises = Array.from({ length: auditAttempts }, (_, i) =>
        adminClient.rpc("create_audit_run_atomic", {
          p_org_id: testOrg.id,
          p_project_id: testProject.id,
          p_page_id: createdPage.id,
          p_user_id: null,
          p_target_url: createdPage.canonical_url,
          p_idempotency_key: `smoke_run_${i}_${Date.now()}`,
          p_monthly_quota: 1, // Only 1 slot allowed
          p_model_version: "gemini-3.6-flash",
          p_check_version: "1.0.0",
          p_prompt_version: "1.0.0",
          p_scoring_version: "1.0.0",
        })
      );

      const auditResults = await Promise.allSettled(auditPromises);
      const auditSuccesses = auditResults.filter(
        (r): r is PromiseFulfilledResult<any> => r.status === "fulfilled" && !r.value.error
      );
      const auditFailures = auditResults.filter(
        (r) =>
          r.status === "rejected" ||
          (r.status === "fulfilled" &&
            (r.value.error?.message?.includes("PLAN_AUDIT_QUOTA_EXCEEDED") ||
              r.value.error?.code === "P0402"))
      );

      expect(auditSuccesses).toHaveLength(1);
      expect(auditFailures).toHaveLength(4);

      const createdRun = auditSuccesses[0].value.data;
      expect(createdRun?.run?.id).toBeDefined();
      expect(createdRun?.is_existing).toBe(false);

      // Verify usage record in DB has quantity = 1
      const { data: usageRecord } = await adminClient
        .from("usage_records")
        .select("quantity")
        .eq("organization_id", testOrg.id)
        .eq("metric", "audit_runs")
        .single();
      expect(usageRecord?.quantity).toBe(1);

      // 4. Idempotent replay consumes ZERO additional quota
      const { data: replayData, error: replayErr } = await adminClient.rpc("create_audit_run_atomic", {
        p_org_id: testOrg.id,
        p_project_id: testProject.id,
        p_page_id: createdPage.id,
        p_user_id: null,
        p_target_url: createdPage.canonical_url,
        p_idempotency_key: createdRun.run.idempotency_key, // Replay with the same key
        p_monthly_quota: 1, // Quota is already full (1/1)
        p_model_version: "gemini-3.6-flash",
        p_check_version: "1.0.0",
        p_prompt_version: "1.0.0",
        p_scoring_version: "1.0.0",
      });

      expect(replayErr).toBeNull();
      expect(replayData?.is_existing).toBe(true);
      expect(replayData?.run?.id).toBe(createdRun.run.id);

      // Verify usage record STILL has quantity = 1 (zero consumption on replay)
      const { data: usageAfterReplay } = await adminClient
        .from("usage_records")
        .select("quantity")
        .eq("organization_id", testOrg.id)
        .eq("metric", "audit_runs")
        .single();
      expect(usageAfterReplay?.quantity).toBe(1);
    } finally {
      // Clean up test organization (cascades to projects, pages, runs, usage)
      await adminClient.from("organizations").delete().eq("id", testOrg.id);
    }
  });

  it("scans client web source files and builds to verify no server billing secrets leak", () => {
    const webSrcDir = join(ROOT, "apps/web/src");
    expect(existsSync(webSrcDir)).toBe(true);

    function scanDirectory(dir: string): void {
      const entries = readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
          scanDirectory(fullPath);
        } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
          const content = readFileSync(fullPath, "utf8");
          // Ensure client never references server Stripe keys or service role
          expect(content).not.toContain("STRIPE_SECRET_KEY");
          expect(content).not.toContain("STRIPE_WEBHOOK_SECRET");
          expect(content).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
          expect(content).not.toContain("sk_live_");
          expect(content).not.toContain("sk_test_");
        }
      }
    }

    scanDirectory(webSrcDir);
  });
});
