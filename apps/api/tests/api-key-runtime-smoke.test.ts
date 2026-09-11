import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { generateApiKey, hashApiKey } from "../src/api-keys/crypto.js";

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

describe("Milestone 7 — Task 7.4: Programmatic API Keys & Usage Governance Live Runtime Smoke", () => {
  it("verifies live Supabase api_keys table, forced RLS, and claim_and_create_programmatic_audit_atomic RPC", async () => {
    if (!supabaseUrl || !serviceKey || !anonKey) {
      console.warn("Skipping live Supabase API key smoke: credentials missing.");
      return;
    }

    expect(supabaseUrl).toContain("qzlffxlmrhqfjeohsnkm.supabase.co");

    const adminClient = createClient(supabaseUrl, serviceKey);
    const anonClient = createClient(supabaseUrl, anonKey);

    // 1. Verify api_keys exists and forced RLS blocks anonymous access
    const { data: anonKeys, error: anonKeyErr } = await anonClient
      .from("api_keys")
      .select("id")
      .limit(5);

    expect(anonKeyErr).toBeNull();
    expect(anonKeys).toHaveLength(0); // RLS returns 0 rows to unauthenticated caller

    // 2. Resolve an authentic user ID for foreign key constraints
    const { data: userListData } = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1 });
    let testUserId: string;
    if (userListData?.users && userListData.users.length > 0) {
      testUserId = userListData.users[0].id;
    } else {
      const { data: newUser } = await adminClient.auth.admin.createUser({
        email: `smoke-api-key-${Date.now()}@pagepilot-test.com`,
        email_confirm: true,
      });
      testUserId = newUser!.user!.id;
    }

    // 3. Setup temporary smoke organization, project, and subscription
    const testOrgId = randomUUID();
    const testOrgSlug = `smoke-apikey-org-${Date.now()}`;
    const testProjId = randomUUID();
    const testOtherOrgId = randomUUID();

    try {
      // Create main org
      await adminClient.from("organizations").insert({
        id: testOrgId,
        name: "Smoke API Keys Org",
        slug: testOrgSlug,
        created_by: testUserId,
      });

      // Create membership
      await adminClient.from("memberships").insert({
        organization_id: testOrgId,
        user_id: testUserId,
        role: "owner",
      });

      // Create subscription with free plan
      await adminClient.from("subscriptions").insert({
        organization_id: testOrgId,
        plan_id: "free",
        status: "active",
      });

      // Create project
      const { error: projErr } = await adminClient.from("projects").insert({
        id: testProjId,
        organization_id: testOrgId,
        name: "Smoke API Project",
        created_by: testUserId,
      });
      expect(projErr).toBeNull();

      // Create separate other org to test cross-tenant project isolation
      await adminClient.from("organizations").insert({
        id: testOtherOrgId,
        name: "Other Org",
        slug: `other-org-${Date.now()}`,
        created_by: testUserId,
      });

      // 4. Test API Key Generation and Persistence (SHA-256 hash storage)
      const { secretKey, keyPrefix, keyHash } = generateApiKey();
      expect(secretKey.startsWith("pp_live_")).toBe(true);
      expect(keyPrefix.startsWith("pp_live_")).toBe(true);
      expect(keyHash).toBe(hashApiKey(secretKey));

      const apiKeyId = randomUUID();
      const { data: insertedKey, error: keyInsertErr } = await adminClient
        .from("api_keys")
        .insert({
          id: apiKeyId,
          organization_id: testOrgId,
          name: "Live Smoke API Key",
          key_prefix: keyPrefix,
          key_hash: keyHash,
          scopes: ["audits:trigger", "audits:read", "projects:read"],
          created_by_user_id: testUserId,
        })
        .select()
        .single();

      expect(keyInsertErr).toBeNull();
      expect(insertedKey).toBeDefined();
      expect(insertedKey.key_prefix).toBe(keyPrefix);
      expect(insertedKey.key_hash).toBe(keyHash);

      // 5. Test RPC: claim_and_create_programmatic_audit_atomic
      const canonicalUrl = "https://example.com/pricing";
      const idempotencyKey = `idemp-${Date.now()}`;
      const fingerprint = createHash("sha256")
        .update(JSON.stringify({ canonicalUrl, projectId: testProjId }))
        .digest("hex");

      // Execution 1: First invocation creates page and queued audit run
      const { data: rpc1, error: rpcErr1 } = await adminClient.rpc(
        "claim_and_create_programmatic_audit_atomic",
        {
          p_org_id: testOrgId,
          p_project_id: testProjId,
          p_canonical_url: canonicalUrl,
          p_idempotency_key: idempotencyKey,
          p_request_fingerprint: fingerprint,
          p_execution_mode: "async",
          p_model_version: "gemini-2.5-flash",
          p_check_version: "2026-08-27",
          p_prompt_version: "2026-08-27",
          p_scoring_version: "2026-08-27",
        },
      );

      expect(rpcErr1).toBeNull();
      expect(rpc1.is_existing).toBe(false);
      expect(rpc1.should_dispatch_workflow).toBe(true);
      expect(rpc1.monitored_page_id).toBeDefined();
      expect(rpc1.run).toBeDefined();
      expect(rpc1.run.execution_mode).toBe("async");
      expect(rpc1.run.status).toBe("queued");
      const firstRunId = rpc1.run.id;

      // Execution 2: Replay with identical idempotency key & fingerprint
      const { data: rpc2, error: rpcErr2 } = await adminClient.rpc(
        "claim_and_create_programmatic_audit_atomic",
        {
          p_org_id: testOrgId,
          p_project_id: testProjId,
          p_canonical_url: canonicalUrl,
          p_idempotency_key: idempotencyKey,
          p_request_fingerprint: fingerprint,
          p_execution_mode: "async",
        },
      );

      expect(rpcErr2).toBeNull();
      expect(rpc2.is_existing).toBe(true);
      expect(rpc2.should_dispatch_workflow).toBe(false);
      expect(rpc2.run.id).toBe(firstRunId); // Exact same run returned, zero duplicate runs

      // Execution 3: Replay with SAME idempotency key but DIFFERENT fingerprint -> must fail with P0409
      const differentFingerprint = createHash("sha256")
        .update(JSON.stringify({ canonicalUrl: "https://example.com/different", projectId: testProjId }))
        .digest("hex");

      const { data: rpc3, error: rpcErr3 } = await adminClient.rpc(
        "claim_and_create_programmatic_audit_atomic",
        {
          p_org_id: testOrgId,
          p_project_id: testProjId,
          p_canonical_url: "https://example.com/different",
          p_idempotency_key: idempotencyKey,
          p_request_fingerprint: differentFingerprint,
          p_execution_mode: "async",
        },
      );

      expect(rpcErr3).toBeDefined();
      expect(rpcErr3!.code).toBe("P0409");
      expect(rpc3).toBeNull();

      // Execution 4: Cross-tenant project isolation inside RPC
      // Trying to run audit in testOtherOrgId using testProjId (which belongs to testOrgId)
      const { data: rpc4, error: rpcErr4 } = await adminClient.rpc(
        "claim_and_create_programmatic_audit_atomic",
        {
          p_org_id: testOtherOrgId,
          p_project_id: testProjId, // Belongs to testOrgId!
          p_canonical_url: canonicalUrl,
          p_idempotency_key: `idemp-other-${Date.now()}`,
          p_request_fingerprint: fingerprint,
          p_execution_mode: "async",
        },
      );

      expect(rpcErr4).toBeDefined();
      expect(rpcErr4!.code).toBe("P0404"); // PROJECT_NOT_FOUND
      expect(rpc4).toBeNull();

      // 6. Test Key Revocation
      const { data: revokedKey, error: revokeErr } = await adminClient
        .from("api_keys")
        .update({
          revoked_at: new Date().toISOString(),
          revoked_by_user_id: testUserId,
          updated_at: new Date().toISOString(),
        })
        .eq("id", apiKeyId)
        .select()
        .single();

      expect(revokeErr).toBeNull();
      expect(revokedKey.revoked_at).not.toBeNull();
    } finally {
      // Cleanup all test data
      await adminClient.from("organizations").delete().eq("id", testOrgId);
      await adminClient.from("organizations").delete().eq("id", testOtherOrgId);
    }
  });
});
