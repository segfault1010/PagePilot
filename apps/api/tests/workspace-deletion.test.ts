import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/http/app.js";
import { MockWorkspaceStore } from "../src/workspace/workspace-store.js";
import { WorkspaceDeletionManager } from "../src/workspace/workspace-deletion-manager.js";
import { MockBillingProvider } from "../src/billing/stripe-provider.js";
import { InMemoryAuditLogsStore } from "../src/audit-logs/audit-logs-store.js";
import { AuditLoggerService } from "../src/audit-logs/audit-logger-service.js";

function createTestAppWithDeletion(
  workspaceStore: MockWorkspaceStore,
  billingProvider: MockBillingProvider,
  auditStore: InMemoryAuditLogsStore,
) {
  const auditLogger = new AuditLoggerService(auditStore);
  const deletionManager = new WorkspaceDeletionManager(
    workspaceStore,
    billingProvider,
    auditLogger,
  );

  const mockVerifyToken = async (token: string) => {
    if (token === "token-owner") return { id: "user-owner", email: "owner@example.com" };
    if (token === "token-admin") return { id: "user-admin", email: "admin@example.com" };
    if (token === "token-member") return { id: "user-member", email: "member@example.com" };
    if (token === "token-viewer") return { id: "user-viewer", email: "viewer@example.com" };
    return null;
  };

  const mockResolveWorkspace = async (user: { id: string; email: string }) => {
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
        createdBy: "user-owner",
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

  return {
    app: createApp({
      verifyToken: mockVerifyToken,
      resolveWorkspace: mockResolveWorkspace,
      getWorkspaceStore: () => workspaceStore,
      workspaceDeletionManager: deletionManager,
      billingProvider,
      auditLogger,
      getAuditLogStore: () => auditStore,
    }),
    deletionManager,
  };
}

describe("Workspace GDPR Deletion API (DELETE /api/workspace)", () => {
  const orgId = "org-tenant-a";
  const orgSlug = "tenant-a";

  function setupTenantData(store: MockWorkspaceStore) {
    store.setTableRows("organizations", orgId, [
      { id: orgId, name: "Tenant A Org", slug: orgSlug, created_at: "2026-08-27T12:00:00.000Z" },
    ]);
    store.setTableRows("memberships", orgId, [
      { id: "m-owner", organization_id: orgId, user_id: "user-owner", role: "owner" },
    ]);
    store.setTableRows("projects", orgId, [
      { id: "p1", organization_id: orgId, name: "Project 1" },
    ]);
    store.setTableRows("subscriptions", orgId, [
      {
        id: "sub-1",
        organization_id: orgId,
        stripe_subscription_id: "sub_stripe_12345",
        stripe_customer_id: "cus_stripe_12345",
        plan_id: "pro",
        status: "active",
      },
    ]);

    // Add storage files (both referenced and orphaned!)
    store.addStorageFile(`orgs/${orgId}/projects/p1/desktop.webp`);
    store.addStorageFile(`orgs/${orgId}/projects/p1/mobile.webp`);
    store.addStorageFile(`orgs/${orgId}/orphaned_upload_123.png`);
    store.addStorageFile(`orgs/other-org-do-not-delete/test.webp`);
  }

  it("strictly requires owner role; rejects admin, member, viewer with 403", async () => {
    const store = new MockWorkspaceStore();
    setupTenantData(store);
    const billing = new MockBillingProvider();
    const auditStore = new InMemoryAuditLogsStore();
    const { app } = createTestAppWithDeletion(store, billing, auditStore);

    const body = { confirmSlug: orgSlug, confirmationText: "DELETE WORKSPACE" };

    const adminRes = await request(app)
      .delete("/api/workspace")
      .set("Authorization", "Bearer token-admin")
      .send(body);
    expect(adminRes.status).toBe(403);
    expect(adminRes.body.error.code).toBe("FORBIDDEN");

    const memberRes = await request(app)
      .delete("/api/workspace")
      .set("Authorization", "Bearer token-member")
      .send(body);
    expect(memberRes.status).toBe(403);

    const viewerRes = await request(app)
      .delete("/api/workspace")
      .set("Authorization", "Bearer token-viewer")
      .send(body);
    expect(viewerRes.status).toBe(403);
  });

  it("rejects confirmation mismatch: invalid slug or confirmationText returns 400", async () => {
    const store = new MockWorkspaceStore();
    setupTenantData(store);
    const billing = new MockBillingProvider();
    const auditStore = new InMemoryAuditLogsStore();
    const { app } = createTestAppWithDeletion(store, billing, auditStore);

    // Wrong slug
    const wrongSlugRes = await request(app)
      .delete("/api/workspace")
      .set("Authorization", "Bearer token-owner")
      .send({ confirmSlug: "wrong-slug", confirmationText: "DELETE WORKSPACE" });
    expect(wrongSlugRes.status).toBe(400);

    // Wrong confirmation text
    const wrongTextRes = await request(app)
      .delete("/api/workspace")
      .set("Authorization", "Bearer token-owner")
      .send({ confirmSlug: orgSlug, confirmationText: "delete workspace" });
    expect(wrongTextRes.status).toBe(400);
  });

  it("executes full deletion lifecycle: cancels billing first, purges database, and cleans storage prefix", async () => {
    const store = new MockWorkspaceStore();
    setupTenantData(store);
    const billing = new MockBillingProvider();
    const auditStore = new InMemoryAuditLogsStore();
    const { app } = createTestAppWithDeletion(store, billing, auditStore);

    const res = await request(app)
      .delete("/api/workspace")
      .set("Authorization", "Bearer token-owner")
      .send({ confirmSlug: orgSlug, confirmationText: "DELETE WORKSPACE" });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.state).toBe("completed");

    // 1. Stripe subscription was canceled
    expect(billing.mockSubscriptionsCanceled).toContain("sub_stripe_12345");

    // 2. Database rows were purged
    expect(store.purgeCalled).toBe(true);
    expect(store.tablesData.get("organizations")?.has(orgId)).toBe(false);
    expect(store.tablesData.get("projects")?.has(orgId)).toBe(false);
    expect(store.tablesData.get("subscriptions")?.has(orgId)).toBe(false);

    // 3. Storage was cleaned including orphaned files, while other org files remain intact
    expect(store.storageCleanCalled).toBe(true);
    expect(store.storageFiles.has(`orgs/${orgId}/projects/p1/desktop.webp`)).toBe(false);
    expect(store.storageFiles.has(`orgs/${orgId}/projects/p1/mobile.webp`)).toBe(false);
    expect(store.storageFiles.has(`orgs/${orgId}/orphaned_upload_123.png`)).toBe(false);
    expect(store.storageFiles.has(`orgs/other-org-do-not-delete/test.webp`)).toBe(true);

    // 4. Audit log was recorded before purge
    const { logs } = await auditStore.query(orgId, { format: "json", limit: 10, offset: 0 });
    expect(logs.some((l) => l.action === "workspace.deletion_requested")).toBe(true);
  });

  it("aborts before database purge if Stripe cancellation fails", async () => {
    const store = new MockWorkspaceStore();
    setupTenantData(store);
    const billing = new MockBillingProvider();
    billing.shouldFailCancel = true; // Simulate Stripe network/server failure!

    const auditStore = new InMemoryAuditLogsStore();
    const { app } = createTestAppWithDeletion(store, billing, auditStore);

    const res = await request(app)
      .delete("/api/workspace")
      .set("Authorization", "Bearer token-owner")
      .send({ confirmSlug: orgSlug, confirmationText: "DELETE WORKSPACE" });

    expect(res.status).toBe(500);

    // Database purge must NEVER have been called!
    expect(store.purgeCalled).toBe(false);
    expect(store.tablesData.get("organizations")?.has(orgId)).toBe(true);
    expect(store.tablesData.get("projects")?.has(orgId)).toBe(true);

    // Job state recorded as failed
    const job = await store.getDeletionJob(orgId);
    expect(job?.state).toBe("failed");
    expect(job?.lastError).toContain("Stripe network error");
  });

  it("enforces lease fencing: rejects stale worker attempting to advance state", async () => {
    const store = new MockWorkspaceStore();
    setupTenantData(store);

    // Create job
    const job = await store.createDeletionJob(orgId, orgSlug, "user-owner", "sub_1", "cus_1");

    // Worker 1 claims job
    const claimed1 = await store.claimDeletionJob(1);
    expect(claimed1).toHaveLength(1);
    const worker1Lease = claimed1[0].leaseToken;

    // Simulate lease expiration / worker 2 claiming the job
    const now = Date.now();
    job.leaseExpiresAt = new Date(now - 1000).toISOString(); // Expire lease
    const claimed2 = await store.claimDeletionJob(1);
    expect(claimed2).toHaveLength(1);
    const worker2Lease = claimed2[0].leaseToken;

    expect(worker1Lease).not.toBe(worker2Lease);

    // Stale Worker 1 attempts to advance job -> MUST BE REJECTED!
    const worker1Advanced = await store.advanceDeletionJob(
      job.id,
      worker1Lease,
      "purging_database",
    );
    expect(worker1Advanced).toBe(false); // Stale worker fenced out!

    // Active Worker 2 advances job -> SUCCEEDS!
    const worker2Advanced = await store.advanceDeletionJob(
      job.id,
      worker2Lease,
      "purging_database",
    );
    expect(worker2Advanced).toBe(true);
  });

  it("handles crash recovery: resumes from cleaning_storage without resurrecting database data", async () => {
    const store = new MockWorkspaceStore();
    setupTenantData(store);
    const billing = new MockBillingProvider();
    const auditStore = new InMemoryAuditLogsStore();
    const deletionManager = new WorkspaceDeletionManager(
      store,
      billing,
      new AuditLoggerService(auditStore),
    );

    // Create job already at cleaning_storage (simulating worker crash right after DB purge)
    const job = await store.createDeletionJob(orgId, orgSlug, "user-owner", null, null);
    job.state = "cleaning_storage";
    job.leaseExpiresAt = new Date(Date.now() - 1000).toISOString(); // Available for claim

    // Claim and process
    const { processed } = await deletionManager.processNextBatch();
    expect(processed).toBe(1);

    const updatedJob = await store.getDeletionJob(orgId);
    expect(updatedJob?.state).toBe("completed");
    expect(store.storageCleanCalled).toBe(true);
    // Database purge was not re-executed
    expect(store.purgeCalled).toBe(false);
  });

  it("is idempotent: repeated deletion requests return existing job without duplicating work", async () => {
    const store = new MockWorkspaceStore();
    setupTenantData(store);
    const billing = new MockBillingProvider();
    const auditStore = new InMemoryAuditLogsStore();
    const { app } = createTestAppWithDeletion(store, billing, auditStore);

    const body = { confirmSlug: orgSlug, confirmationText: "DELETE WORKSPACE" };

    // Request 1
    const res1 = await request(app)
      .delete("/api/workspace")
      .set("Authorization", "Bearer token-owner")
      .send(body);
    expect(res1.status).toBe(200);
    const jobId1 = res1.body.jobId;

    // Request 2 (identical repeated call)
    const res2 = await request(app)
      .delete("/api/workspace")
      .set("Authorization", "Bearer token-owner")
      .send(body);
    expect(res2.status).toBe(200);
    expect(res2.body.jobId).toBe(jobId1);
  });

  it("rejects purgeWorkspaceAtomic when confirmation phrase does not equal DELETE WORKSPACE", async () => {
    const store = new MockWorkspaceStore();
    setupTenantData(store);
    await expect(
      store.purgeWorkspaceAtomic(orgId, "user-owner", orgSlug, "WRONG PHRASE"),
    ).rejects.toThrow('Invalid confirmation phrase: expected "DELETE WORKSPACE"');
  });
});
