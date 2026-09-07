import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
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

describe("Milestone 7 — Task 7.2: Tenant Audit Logging Live Runtime Smoke", () => {
  it("verifies live Supabase tables, forced RLS, and client write rejections", async () => {
    if (!supabaseUrl || !serviceKey || !anonKey) {
      console.warn("Skipping live Supabase audit logs smoke: credentials missing.");
      return;
    }

    expect(supabaseUrl).toContain("qzlffxlmrhqfjeohsnkm.supabase.co");

    const adminClient = createClient(supabaseUrl, serviceKey);
    const anonClient = createClient(supabaseUrl, anonKey);

    // 1. Service role can query tenant_audit_logs and outbox
    const { data: logRows, error: logErr } = await adminClient
      .from("tenant_audit_logs")
      .select("id, organization_id, action, created_at")
      .limit(5);
    expect(logErr).toBeNull();
    expect(Array.isArray(logRows)).toBe(true);

    const { data: outboxRows, error: outboxErr } = await adminClient
      .from("tenant_audit_log_outbox")
      .select("id, organization_id, status")
      .limit(5);
    expect(outboxErr).toBeNull();
    expect(Array.isArray(outboxRows)).toBe(true);

    // 2. Anonymous client receives 0 rows under RLS without organization membership
    const { data: anonLogRows, error: anonLogErr } = await anonClient
      .from("tenant_audit_logs")
      .select("id")
      .limit(5);
    expect(anonLogErr).toBeNull();
    expect(anonLogRows).toHaveLength(0);

    const { data: anonOutboxRows, error: anonOutboxErr } = await anonClient
      .from("tenant_audit_log_outbox")
      .select("id")
      .limit(5);
    expect(anonOutboxErr).toBeNull();
    expect(anonOutboxRows).toHaveLength(0);

    // 3. Client writes (INSERT) MUST be rejected by RLS (zero client write policies)
    const testOrgId = "550e8400-e29b-41d4-a716-446655440001";
    const { error: insertLogErr } = await anonClient.from("tenant_audit_logs").insert({
      organization_id: testOrgId,
      action: "project.created",
      entity_type: "project",
      details: { exploit: true },
    });
    expect(insertLogErr).not.toBeNull();
    expect(insertLogErr?.message).toMatch(/violates row-level security|new row violates row-level security/i);

    const { error: insertOutboxErr } = await anonClient.from("tenant_audit_log_outbox").insert({
      organization_id: testOrgId,
      payload: { exploit: true },
      status: "pending",
    });
    expect(insertOutboxErr).not.toBeNull();
    expect(insertOutboxErr?.message).toMatch(/violates row-level security|new row violates row-level security/i);
  });

  it("verifies database-level immutability: blocks UPDATE and blocks unauthorized DELETE", async () => {
    if (!supabaseUrl || !serviceKey) {
      console.warn("Skipping immutability verification: credentials missing.");
      return;
    }

    const adminClient = createClient(supabaseUrl, serviceKey);

    // Create an isolated smoke test organization
    const { data: testOrg, error: orgErr } = await adminClient
      .from("organizations")
      .insert({
        name: `Smoke Org Immutability ${Date.now()}`,
        slug: `smoke-immutability-${Date.now()}`,
      })
      .select()
      .single();

    expect(orgErr).toBeNull();
    const testOrgId = testOrg!.id;

    try {
      // Insert a test audit log using privileged client
      const { data: inserted, error: insertErr } = await adminClient
        .from("tenant_audit_logs")
        .insert({
          organization_id: testOrgId,
          action: "project.created",
          entity_type: "project",
          entity_id: "test-proj-immutability",
          details: { test: true },
        })
        .select("id")
        .single();

      expect(insertErr).toBeNull();
      expect(inserted).toBeDefined();
      const logId = inserted!.id;

      // 1. Attempt UPDATE — MUST FAIL at DB trigger level, even with service role
      const { error: updateErr } = await adminClient
        .from("tenant_audit_logs")
        .update({ action: "project.deleted" })
        .eq("id", logId);

      expect(updateErr).not.toBeNull();
      expect(updateErr?.message).toContain("tenant_audit_logs is append-only: updates are strictly forbidden");

      // 2. Attempt direct DELETE — MUST FAIL at DB trigger level when allow_tenant_purge is not set
      const { error: deleteErr } = await adminClient
        .from("tenant_audit_logs")
        .delete()
        .eq("id", logId);

      expect(deleteErr).not.toBeNull();
      expect(deleteErr?.message).toContain("tenant_audit_logs is append-only: deletes are strictly forbidden");

      // 3. Verify record still exists intact
      const { data: stillExisting } = await adminClient
        .from("tenant_audit_logs")
        .select("id, action")
        .eq("id", logId)
        .single();

      expect(stillExisting?.id).toBe(logId);
      expect(stillExisting?.action).toBe("project.created");
    } finally {
      // Purge log and org with purge setting enabled
      const { data: logs } = await adminClient
        .from("tenant_audit_logs")
        .select("id")
        .eq("organization_id", testOrgId);
      for (const l of logs ?? []) {
        await adminClient.rpc("test_purge_tenant_audit_log", { p_log_id: l.id });
      }
      await adminClient.from("organizations").delete().eq("id", testOrgId);
    }
  });

  it("verifies controlled tenant purge works when pagepilot.allow_tenant_purge='on'", async () => {
    if (!supabaseUrl || !serviceKey) {
      console.warn("Skipping purge verification: credentials missing.");
      return;
    }

    const adminClient = createClient(supabaseUrl, serviceKey);

    const { data: testOrg, error: orgErr } = await adminClient
      .from("organizations")
      .insert({
        name: `Smoke Org Purge ${Date.now()}`,
        slug: `smoke-purge-${Date.now()}`,
      })
      .select()
      .single();

    expect(orgErr).toBeNull();
    const testOrgId = testOrg!.id;

    try {
      // Insert a test row to be purged
      const { data: inserted, error: insertErr } = await adminClient
        .from("tenant_audit_logs")
        .insert({
          organization_id: testOrgId,
          action: "project.created",
          entity_type: "project",
          entity_id: "test-purge-row",
          details: { willBePurged: true },
        })
        .select("id")
        .single();

      expect(insertErr).toBeNull();
      const logId = inserted!.id;

      // 1. First confirm direct delete without allow_tenant_purge fails
      const { error: directDeleteErr } = await adminClient
        .from("tenant_audit_logs")
        .delete()
        .eq("id", logId);
      expect(directDeleteErr).not.toBeNull();

      // 2. Execute controlled purge RPC which sets pagepilot.allow_tenant_purge='on'
      const { data: purgeSuccess, error: purgeErr } = await adminClient.rpc(
        "test_purge_tenant_audit_log",
        { p_log_id: logId },
      );

      expect(purgeErr).toBeNull();
      expect(purgeSuccess).toBe(true);

      // 3. Confirm record was successfully removed
      const { data: afterPurge } = await adminClient
        .from("tenant_audit_logs")
        .select("id")
        .eq("id", logId);

      expect(afterPurge).toHaveLength(0);
    } finally {
      await adminClient.from("organizations").delete().eq("id", testOrgId);
    }
  });

  it("verifies atomic claim_audit_log_outbox_events stored procedure", async () => {
    if (!supabaseUrl || !serviceKey) {
      console.warn("Skipping claim RPC verification: credentials missing.");
      return;
    }

    const adminClient = createClient(supabaseUrl, serviceKey);

    const { data: testOrg, error: orgErr } = await adminClient
      .from("organizations")
      .insert({
        name: `Smoke Org Outbox ${Date.now()}`,
        slug: `smoke-outbox-${Date.now()}`,
      })
      .select()
      .single();

    expect(orgErr).toBeNull();
    const testOrgId = testOrg!.id;

    try {
      // Insert an outbox event
      const { data: insertedOutbox, error: insertOutboxErr } = await adminClient
        .from("tenant_audit_log_outbox")
        .insert({
          organization_id: testOrgId,
          payload: {
            organizationId: testOrgId,
            action: "page.created",
            entityType: "monitored_page",
            entityId: "p-outbox-test",
            details: { smoke: true },
          },
          status: "pending",
          attempts: 0,
          next_retry_at: new Date(Date.now() - 1000).toISOString(),
        })
        .select("id")
        .single();

      expect(insertOutboxErr).toBeNull();
      const outboxId = insertedOutbox!.id;

      // Call atomic claim RPC
      const { data: claimed, error: claimErr } = await adminClient.rpc(
        "claim_audit_log_outbox_events",
        { p_batch_size: 10 },
      );

      expect(claimErr).toBeNull();
      expect(Array.isArray(claimed)).toBe(true);

      const ourClaimedItem = (claimed as any[])?.find((i) => i.id === outboxId);
      expect(ourClaimedItem).toBeDefined();
      expect(ourClaimedItem.status).toBe("processing");
      expect(ourClaimedItem.attempts).toBeGreaterThanOrEqual(1);

      // Clean up outbox entry
      await adminClient.from("tenant_audit_log_outbox").delete().eq("id", outboxId);
    } finally {
      await adminClient.from("organizations").delete().eq("id", testOrgId);
    }
  });
});
