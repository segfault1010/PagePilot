import { inngestClient } from "../client.js";
import { AUDIT_REQUESTED_EVENT } from "@pagepilot/contracts";
import type { WorkflowDeps } from "../types.js";

/**
 * Durable server-side workflow to recover stale queued async audits
 * and clean up orphaned sync runs following process crash or timeout.
 */
export function createQueuedAuditReconciliationWorkflow(deps: WorkflowDeps) {
  const client = deps.client ?? inngestClient;

  return client.createFunction(
    {
      id: "reconcile-queued-audits",
      name: "Reconcile Queued Audits and Clean Stale Sync Runs",
      triggers: [
        { cron: "*/5 * * * *" },
        { event: "audit/reconciliation.requested" },
      ],
    },
    async ({ step }) => {
      // Step 1: Recover stale queued async runs (older than 2 minutes)
      const recovered = await step.run("recover-stale-async-runs", async () => {
        if (!deps.auditStore.listStaleQueuedAsyncRuns) {
          return { count: 0, dispatchedRunIds: [] };
        }

        const staleRuns = await deps.auditStore.listStaleQueuedAsyncRuns(2, 50);
        const dispatchedRunIds: string[] = [];

        for (const run of staleRuns) {
          await client.send({
            name: AUDIT_REQUESTED_EVENT,
            data: {
              auditRunId: run.id,
              organizationId: run.organizationId,
              projectId: run.projectId,
              monitoredPageId: run.monitoredPageId,
            },
          });
          dispatchedRunIds.push(run.id);
        }

        return { count: dispatchedRunIds.length, dispatchedRunIds };
      });

      // Step 2: Clean up orphaned sync runs left in queued or running status after process crash/timeout (>3 minutes)
      const cleanedSync = await step.run("cleanup-orphaned-sync-runs", async () => {
        if (!deps.auditStore.cleanupOrphanedSyncRuns) {
          return { count: 0 };
        }
        const count = await deps.auditStore.cleanupOrphanedSyncRuns(3, 50);
        return { count };
      });

      return {
        recoveredAsyncCount: recovered.count,
        cleanedSyncCount: cleanedSync.count,
      };
    },
  );
}
