import type {
  WorkspaceDeletionJob,
} from "@pagepilot/contracts";
import type { AuditLoggerService } from "../audit-logs/audit-logger-service.js";
import type { BillingProvider } from "../billing/stripe-provider.js";
import type { WorkspaceStore } from "./workspace-store.js";

export interface RequestDeletionParams {
  organizationId: string;
  organizationSlug: string;
  organizationName: string;
  actorUserId: string;
  actorEmail?: string;
  actorRole: "owner";
  confirmSlug: string;
  confirmationPhrase: string;
  stripeSubscriptionId?: string | null;
  stripeCustomerId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export class WorkspaceDeletionManager {
  private store: WorkspaceStore;
  private billingProvider?: BillingProvider;
  private auditLogger?: AuditLoggerService;

  constructor(
    store: WorkspaceStore,
    billingProvider?: BillingProvider,
    auditLogger?: AuditLoggerService,
  ) {
    this.store = store;
    this.billingProvider = billingProvider;
    this.auditLogger = auditLogger;
  }

  /**
   * Request workspace deletion by organization owner.
   * Validates slug confirmation, ensures idempotency, records audit log,
   * creates durable deletion job, and drives state machine execution.
   */
  async requestDeletion(params: RequestDeletionParams): Promise<WorkspaceDeletionJob> {
    if (params.confirmSlug !== params.organizationSlug) {
      throw new Error(
        `Confirmation slug mismatch: expected '${params.organizationSlug}', got '${params.confirmSlug}'`,
      );
    }

    if (params.confirmationPhrase !== "DELETE WORKSPACE") {
      throw new Error(
        `Confirmation phrase mismatch: expected 'DELETE WORKSPACE', got '${params.confirmationPhrase}'`,
      );
    }

    // Check for existing active or completed deletion job (idempotent)
    const existing = await this.store.getDeletionJob(params.organizationId);
    if (existing && existing.state !== "failed") {
      if (existing.state === "completed") {
        return existing;
      }
      // Job is in-progress, resume/drive processing
      await this.processNextBatch();
      return (await this.store.getDeletionJob(params.organizationId)) || existing;
    }

    // Record immutable audit event before database purge begins
    if (this.auditLogger) {
      try {
        await this.auditLogger.log({
          organizationId: params.organizationId,
          actorUserId: params.actorUserId,
          actorRole: params.actorRole,
          action: "workspace.deletion_requested",
          entityType: "workspace",
          entityId: params.organizationId,
          details: {
            organizationSlug: params.organizationSlug,
            organizationName: params.organizationName,
            stripeSubscriptionId: params.stripeSubscriptionId ?? null,
            stripeCustomerId: params.stripeCustomerId ?? null,
          },
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
        });
      } catch (err: any) {
        console.warn(`[deletion-manager] Warning: failed to log audit event before purge: ${err?.message}`);
      }
    }

    // Create durable deletion job in pending state
    const job = await this.store.createDeletionJob(
      params.organizationId,
      params.organizationSlug,
      params.actorUserId,
      params.stripeSubscriptionId,
      params.stripeCustomerId,
    );

    // Process job through state machine
    await this.processNextBatch();

    return (await this.store.getDeletionJob(params.organizationId)) || job;
  }

  /**
   * Claims and processes a batch of eligible deletion jobs with lease fencing.
   */
  async processNextBatch(batchSize = 1): Promise<{ processed: number }> {
    const claimedJobs = await this.store.claimDeletionJob(batchSize);
    let processed = 0;

    for (const job of claimedJobs) {
      const handled = await this.processClaimedJob(job);
      if (handled) processed++;
    }

    return { processed };
  }

  /**
   * Drives a single claimed job through state transitions with strict lease fencing.
   * If any advance call returns false, execution aborts immediately (stale worker fenced out).
   */
  async processClaimedJob(job: {
    jobId: string;
    organizationId: string;
    organizationSlug: string;
    actorUserId: string;
    stripeSubscriptionId?: string | null;
    stripeCustomerId?: string | null;
    state: string;
    leaseToken: string;
    attempts: number;
  }): Promise<boolean> {
    let currentState = job.state;
    const leaseToken = job.leaseToken;

    try {
      // Step 1: Cancel billing if subscription exists
      if (currentState === "pending") {
        if (job.stripeSubscriptionId && this.billingProvider) {
          const ok = await this.store.advanceDeletionJob(
            job.jobId,
            leaseToken,
            "canceling_billing",
          );
          if (!ok) return false; // Fenced out
          currentState = "canceling_billing";

          try {
            await this.billingProvider.cancelSubscription(job.stripeSubscriptionId);
          } catch (billingErr: any) {
            console.error(
              `[deletion-manager] Failed to cancel Stripe subscription ${job.stripeSubscriptionId}:`,
              billingErr?.message,
            );
            await this.store.advanceDeletionJob(
              job.jobId,
              leaseToken,
              "failed",
              `Stripe cancellation failed: ${billingErr?.message}`,
            );
            return false;
          }
        }

        const ok = await this.store.advanceDeletionJob(
          job.jobId,
          leaseToken,
          "purging_database",
        );
        if (!ok) return false; // Fenced out
        currentState = "purging_database";
      } else if (currentState === "canceling_billing") {
        if (job.stripeSubscriptionId && this.billingProvider) {
          try {
            await this.billingProvider.cancelSubscription(job.stripeSubscriptionId);
          } catch (billingErr: any) {
            console.error(
              `[deletion-manager] Failed to cancel Stripe subscription ${job.stripeSubscriptionId}:`,
              billingErr?.message,
            );
            await this.store.advanceDeletionJob(
              job.jobId,
              leaseToken,
              "failed",
              `Stripe cancellation failed: ${billingErr?.message}`,
            );
            return false;
          }
        }

        const ok = await this.store.advanceDeletionJob(
          job.jobId,
          leaseToken,
          "purging_database",
        );
        if (!ok) return false; // Fenced out
        currentState = "purging_database";
      }

      // Step 2: Atomic database purge
      if (currentState === "purging_database") {
        const purgeResult = await this.store.purgeWorkspaceAtomic(
          job.organizationId,
          job.actorUserId,
          job.organizationSlug,
          "DELETE WORKSPACE",
        );

        if (!purgeResult.success && purgeResult.code !== "WORKSPACE_NOT_FOUND") {
          throw new Error(purgeResult.message || "Database purge failed");
        }

        const ok = await this.store.advanceDeletionJob(
          job.jobId,
          leaseToken,
          "cleaning_storage",
        );
        if (!ok) return false; // Fenced out
        currentState = "cleaning_storage";
      }

      // Step 3: Authoritative recursive storage cleanup
      if (currentState === "cleaning_storage") {
        const { filesDeleted } = await this.store.cleanStoragePrefix(job.organizationId);

        const ok = await this.store.advanceDeletionJob(
          job.jobId,
          leaseToken,
          "completed",
          null,
          filesDeleted,
        );
        if (!ok) return false; // Fenced out
        return true;
      }

      return true;
    } catch (err: any) {
      console.error(`[deletion-manager] Error processing deletion job ${job.jobId}:`, err);
      // If error occurs before DB purge, mark failed.
      // If error occurs during storage clean, leave at cleaning_storage so next run retries storage cleanup without touching DB!
      if (currentState !== "cleaning_storage") {
        await this.store.advanceDeletionJob(
          job.jobId,
          leaseToken,
          "failed",
          err?.message || "Unknown error during deletion",
        );
      }
      return false;
    }
  }
}
