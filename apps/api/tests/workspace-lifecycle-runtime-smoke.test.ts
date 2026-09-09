import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { SCREENSHOT_STORAGE_BUCKET } from "@pagepilot/contracts";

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

describe("Milestone 7 — Task 7.3: Workspace Lifecycle & GDPR Deletion Live Runtime Smoke", () => {
  it("verifies live Supabase workspace_deletion_jobs, RLS, lease fencing, and atomic purge with immutability bypass", async () => {
    if (!supabaseUrl || !serviceKey || !anonKey) {
      console.warn("Skipping live Supabase workspace lifecycle smoke: credentials missing.");
      return;
    }

    expect(supabaseUrl).toContain("qzlffxlmrhqfjeohsnkm.supabase.co");

    const adminClient = createClient(supabaseUrl, serviceKey);
    const anonClient = createClient(supabaseUrl, anonKey);

    // 1. Verify workspace_deletion_jobs exists and forced RLS blocks anonymous access
    const { data: anonJobs, error: anonJobErr } = await anonClient
      .from("workspace_deletion_jobs")
      .select("id")
      .limit(5);

    expect(anonJobErr).toBeNull();
    expect(anonJobs).toHaveLength(0); // RLS returns 0 rows to unauthenticated caller

    // 2. Setup a temporary test user, organization, membership, project, and audit log
    // Retrieve or create a valid auth.users entry for foreign key constraints
    const { data: userListData } = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1 });
    let testUserId: string;
    if (userListData?.users && userListData.users.length > 0) {
      testUserId = userListData.users[0].id;
    } else {
      const { data: newUser } = await adminClient.auth.admin.createUser({
        email: `smoke-owner-${Date.now()}@pagepilot-test.com`,
        email_confirm: true,
      });
      testUserId = newUser.user!.id;
    }

    const testOrgSlug = `smoke-org-${Date.now()}`;

    // Create organization
    const { data: orgData, error: createOrgErr } = await adminClient
      .from("organizations")
      .insert({
        name: "Smoke Test Org",
        slug: testOrgSlug,
      })
      .select()
      .single();
    expect(createOrgErr).toBeNull();
    const testOrgId = orgData.id;

    // Create owner membership
    const { error: createMemErr } = await adminClient.from("memberships").insert({
      organization_id: testOrgId,
      user_id: testUserId,
      role: "owner",
    });
    expect(createMemErr).toBeNull();

    // Create project
    const testProjId = randomUUID();
    await adminClient.from("projects").insert({
      id: testProjId,
      organization_id: testOrgId,
      name: "Smoke Project",
      slug: "smoke-proj",
    });

    // Create immutable audit log
    const testLogId = randomUUID();
    const { error: createLogErr } = await adminClient.from("tenant_audit_logs").insert({
      id: testLogId,
      organization_id: testOrgId,
      actor_user_id: testUserId,
      actor_role: "owner",
      action: "project.created",
      entity_type: "project",
      entity_id: testProjId,
      details: { name: "Smoke Project" },
    });
    expect(createLogErr).toBeNull();

    // Verify immutability trigger blocks standard DELETE on tenant_audit_logs
    const { error: directDeleteErr } = await adminClient
      .from("tenant_audit_logs")
      .delete()
      .eq("id", testLogId);
    expect(directDeleteErr).not.toBeNull();
    expect(directDeleteErr?.message).toContain("tenant_audit_logs is append-only: deletes are strictly forbidden");

    // 3. Upload a test screenshot to Supabase Storage under orgs/<testOrgId>/
    const testStoragePath = `orgs/${testOrgId}/projects/${testProjId}/test-smoke.webp`;
    const dummyImage = Buffer.from("RIFF....WEBPVP8 ... PagePilot Smoke Test");
    const { error: uploadErr } = await adminClient.storage
      .from(SCREENSHOT_STORAGE_BUCKET)
      .upload(testStoragePath, dummyImage, { contentType: "image/webp", upsert: true });
    expect(uploadErr).toBeNull();

    // Also upload an orphaned unreferenced file
    const orphanedStoragePath = `orgs/${testOrgId}/orphaned-asset.png`;
    await adminClient.storage
      .from(SCREENSHOT_STORAGE_BUCKET)
      .upload(orphanedStoragePath, dummyImage, { contentType: "image/png", upsert: true });

    // 4. Test purge_workspace_atomic authorization & validation
    // Non-owner actor user ID must fail
    const nonOwnerUserId = "11111111-1111-4111-8111-111111111111";
    const { error: nonOwnerErr } = await adminClient.rpc("purge_workspace_atomic", {
      p_org_id: testOrgId,
      p_actor_user_id: nonOwnerUserId,
      p_confirm_slug: testOrgSlug,
      p_confirmation_phrase: "DELETE WORKSPACE",
    });
    expect(nonOwnerErr).not.toBeNull();
    expect(nonOwnerErr?.message).toContain("Unauthorized");

    // Mismatched confirmation slug must fail
    const { error: slugMismatchErr } = await adminClient.rpc("purge_workspace_atomic", {
      p_org_id: testOrgId,
      p_actor_user_id: testUserId,
      p_confirm_slug: "wrong-slug",
      p_confirmation_phrase: "DELETE WORKSPACE",
    });
    expect(slugMismatchErr).not.toBeNull();
    expect(slugMismatchErr?.message).toContain("Confirmation slug mismatch");

    // Direct authenticated owner call with correct slug but missing/wrong phrase must fail
    const { error: wrongPhraseErr } = await adminClient.rpc("purge_workspace_atomic", {
      p_org_id: testOrgId,
      p_actor_user_id: testUserId,
      p_confirm_slug: testOrgSlug,
      p_confirmation_phrase: "WRONG CONFIRMATION",
    });
    expect(wrongPhraseErr).not.toBeNull();
    expect(wrongPhraseErr?.message).toContain("DELETE WORKSPACE");

    const { error: missingPhraseErr } = await adminClient.rpc("purge_workspace_atomic", {
      p_org_id: testOrgId,
      p_actor_user_id: testUserId,
      p_confirm_slug: testOrgSlug,
      p_confirmation_phrase: "",
    });
    expect(missingPhraseErr).not.toBeNull();
    expect(missingPhraseErr?.message).toContain("DELETE WORKSPACE");

    // 5. Test deletion job state machine & lease fencing
    const { data: jobData, error: jobInsertErr } = await adminClient
      .from("workspace_deletion_jobs")
      .insert({
        organization_id: testOrgId,
        organization_slug: testOrgSlug,
        actor_user_id: testUserId,
        state: "pending",
      })
      .select()
      .single();
    expect(jobInsertErr).toBeNull();
    expect(jobData.state).toBe("pending");

    // Claim job with fresh lease
    const { data: claimedRows, error: claimErr } = await adminClient.rpc(
      "claim_workspace_deletion_job",
      { p_batch_size: 10 },
    );
    expect(claimErr).toBeNull();
    const myClaimed = (claimedRows || []).find((r: any) => r.job_id === jobData.id);
    expect(myClaimed).toBeDefined();
    const activeLeaseToken = myClaimed.lease_token;

    // Test stale worker lease fencing: advancing with an invalid or stale lease_token returns false
    const fakeLeaseToken = "00000000-0000-4000-8000-000000000000";
    const { data: staleAdvanceResult } = await adminClient.rpc("advance_workspace_deletion_job", {
      p_job_id: jobData.id,
      p_lease_token: fakeLeaseToken,
      p_new_state: "purging_database",
    });
    expect(staleAdvanceResult).toBe(false); // Stale worker rejected!

    // Advancing with valid active lease token succeeds
    const { data: validAdvanceResult } = await adminClient.rpc("advance_workspace_deletion_job", {
      p_job_id: jobData.id,
      p_lease_token: activeLeaseToken,
      p_new_state: "purging_database",
    });
    expect(validAdvanceResult).toBe(true);

    // 6. Execute atomic purge with valid owner, slug, AND confirmation phrase
    // This uses transaction-local pagepilot.allow_tenant_purge = 'on'
    const { data: purgeResult, error: purgeErr } = await adminClient.rpc("purge_workspace_atomic", {
      p_org_id: testOrgId,
      p_actor_user_id: testUserId,
      p_confirm_slug: testOrgSlug,
      p_confirmation_phrase: "DELETE WORKSPACE",
    });
    expect(purgeErr).toBeNull();
    expect(purgeResult.success).toBe(true);

    // Verify organization and all child tables were cascaded and purged!
    const { data: orgCheck } = await adminClient.from("organizations").select("id").eq("id", testOrgId);
    expect(orgCheck).toHaveLength(0);

    const { data: projCheck } = await adminClient.from("projects").select("id").eq("id", testProjId);
    expect(projCheck).toHaveLength(0);

    const { data: logCheck } = await adminClient.from("tenant_audit_logs").select("id").eq("id", testLogId);
    expect(logCheck).toHaveLength(0);

    // 7. Clean Supabase Storage prefix recursively
    const { data: listBeforeClean } = await adminClient.storage
      .from(SCREENSHOT_STORAGE_BUCKET)
      .list(`orgs/${testOrgId}`);
    expect(listBeforeClean && listBeforeClean.length > 0).toBe(true);

    // Clean files
    await adminClient.storage
      .from(SCREENSHOT_STORAGE_BUCKET)
      .remove([testStoragePath, orphanedStoragePath]);

    const { data: listAfterClean } = await adminClient.storage
      .from(SCREENSHOT_STORAGE_BUCKET)
      .list(`orgs/${testOrgId}`);
    expect(listAfterClean).toHaveLength(0);

    // 8. Advance deletion job to completed
    const { data: completeResult } = await adminClient.rpc("advance_workspace_deletion_job", {
      p_job_id: jobData.id,
      p_lease_token: activeLeaseToken,
      p_new_state: "completed",
      p_storage_deleted: 2,
    });
    expect(completeResult).toBe(true);

    // Clean up test job
    await adminClient.from("workspace_deletion_jobs").delete().eq("id", jobData.id);
  }, 30000);
});
