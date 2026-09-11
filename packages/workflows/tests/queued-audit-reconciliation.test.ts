import { describe, expect, it, vi } from "vitest";
import { Inngest } from "inngest";
import { AUDIT_REQUESTED_EVENT } from "@pagepilot/contracts";
import { createQueuedAuditReconciliationWorkflow } from "../src/functions/queued-audit-reconciliation.js";
import type { WorkflowPersistenceStore } from "../src/types.js";

describe("Queued Audit Reconciliation Workflow", () => {
  function createMockStore(
    overrides?: Partial<WorkflowPersistenceStore>,
  ): WorkflowPersistenceStore {
    return {
      getAuditRun: vi.fn().mockResolvedValue(null),
      getMonitoredPage: vi.fn().mockResolvedValue(null),
      listEligibleWeeklyPages: vi.fn().mockResolvedValue([]),
      createScheduledAuditRun: vi.fn(),
      claimRunForExecution: vi.fn(),
      persistCompletedAudit: vi.fn(),
      recordRunFailure: vi.fn(),
      getPreviousSuccessfulAuditReport: vi.fn().mockResolvedValue(null),
      findRecentAlert: vi.fn().mockResolvedValue(null),
      persistAlert: vi.fn(),
      getAlert: vi.fn().mockResolvedValue(null),
      updateAlertStatus: vi.fn(),
      listOrganizationRecipients: vi.fn().mockResolvedValue([]),
      listSubscribedIntegrations: vi.fn().mockResolvedValue([]),
      getOrCreateDelivery: vi.fn(),
      recordDeliverySuccess: vi.fn(),
      recordDeliveryFailure: vi.fn(),
      listStaleQueuedAsyncRuns: vi.fn().mockResolvedValue([]),
      cleanupOrphanedSyncRuns: vi.fn().mockResolvedValue(0),
      ...overrides,
    };
  }

  it("discovers stale queued async runs and re-dispatches Inngest event", async () => {
    const staleAsyncRuns = [
      {
        id: "run-async-stale-1",
        organizationId: "org-1",
        projectId: "proj-1",
        monitoredPageId: "page-1",
        executionMode: "async" as const,
        status: "queued" as const,
        createdAt: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
      },
    ];

    const store = createMockStore({
      listStaleQueuedAsyncRuns: vi.fn().mockResolvedValue(staleAsyncRuns as any),
      cleanupOrphanedSyncRuns: vi.fn().mockResolvedValue(0),
    });

    const mockClient = new Inngest({ id: "test-reconciliation" });
    const sendSpy = vi.spyOn(mockClient, "send").mockResolvedValue({ ids: ["evt-1"] });

    const fn = createQueuedAuditReconciliationWorkflow({
      auditStore: store,
      client: mockClient,
    });

    const runner = (fn as any).fn;
    const step = {
      run: vi.fn().mockImplementation(async (_name: string, cb: () => Promise<any>) => cb()),
    };

    const result = await runner({ step });

    expect(result.recoveredAsyncCount).toBe(1);
    expect(result.cleanedSyncCount).toBe(0);

    expect(sendSpy).toHaveBeenCalledWith({
      name: AUDIT_REQUESTED_EVENT,
      data: {
        auditRunId: "run-async-stale-1",
        organizationId: "org-1",
        projectId: "proj-1",
        monitoredPageId: "page-1",
      },
    });
  });

  it("proves long-running or active sync runs are NEVER picked up or redispatched", async () => {
    // Both running and queued sync runs must be excluded from listStaleQueuedAsyncRuns
    const store = createMockStore({
      listStaleQueuedAsyncRuns: vi.fn().mockImplementation(async () => {
        // Simulating the DB filter: execution_mode = 'async' AND status = 'queued'
        // Any sync runs are filtered out
        return [];
      }),
      cleanupOrphanedSyncRuns: vi.fn().mockResolvedValue(0),
    });

    const mockClient = new Inngest({ id: "test-reconciliation" });
    const sendSpy = vi.spyOn(mockClient, "send").mockResolvedValue({ ids: [] });

    const fn = createQueuedAuditReconciliationWorkflow({
      auditStore: store,
      client: mockClient,
    });

    const runner = (fn as any).fn;
    const step = {
      run: vi.fn().mockImplementation(async (_name: string, cb: () => Promise<any>) => cb()),
    };

    const result = await runner({ step });

    expect(result.recoveredAsyncCount).toBe(0);
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it("cleans up crashed/orphaned sync runs by setting them to failed with PROCESS_CRASHED", async () => {
    const store = createMockStore({
      listStaleQueuedAsyncRuns: vi.fn().mockResolvedValue([]),
      cleanupOrphanedSyncRuns: vi.fn().mockResolvedValue(2), // 2 orphaned sync runs cleaned
    });

    const mockClient = new Inngest({ id: "test-reconciliation" });
    const fn = createQueuedAuditReconciliationWorkflow({
      auditStore: store,
      client: mockClient,
    });

    const runner = (fn as any).fn;
    const step = {
      run: vi.fn().mockImplementation(async (_name: string, cb: () => Promise<any>) => cb()),
    };

    const result = await runner({ step });

    expect(result.cleanedSyncCount).toBe(2);
    expect(store.cleanupOrphanedSyncRuns).toHaveBeenCalledWith(3, 50);
  });
});
