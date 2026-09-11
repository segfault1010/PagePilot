import type {
  ClaimedWorkspaceDeletionJob,
  WorkspaceDeletionJob,
  WorkspaceDeletionState,
} from "@pagepilot/contracts";
import {
  SCREENSHOT_STORAGE_BUCKET,
  WORKSPACE_EXPORT_SCHEMA_VERSION,
} from "@pagepilot/contracts";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Response } from "express";
import {
  createPrivilegedSupabaseClient,
  createServerSupabaseClient,
  getServerAuthConfig,
} from "../auth/supabase-server.js";

export interface StreamExportResult {
  recordCount: number;
  tablesExported: number;
}

export interface WorkspaceExportTables {
  organizations: any[];
  memberships: any[];
  projects: any[];
  monitored_pages: any[];
  audit_runs: any[];
  audit_reports: any[];
  score_snapshots: any[];
  findings: any[];
  recommendations: any[];
  alerts: any[];
  alert_deliveries: any[];
  work_items: any[];
  work_item_activities: any[];
  report_share_links: any[];
  integration_connections: any[];
  page_analytics_snapshots: any[];
  audit_screenshots: any[];
  visual_analysis_reviews: any[];
  visual_diff_results: any[];
  page_performance_metrics: any[];
  accessibility_evaluations: any[];
  accessibility_evidence: any[];
  subscriptions: any[];
  usage_records: any[];
  tenant_audit_logs: any[];
  api_keys: any[];
}

export type ExportTableName = keyof WorkspaceExportTables;

export interface WorkspaceExportData {
  schemaVersion: string;
  exportedAt: string;
  organizationId: string;
  notice: string;
  tables: WorkspaceExportTables;
}

export interface WorkspaceStore {
  streamExportToResponse(
    organizationId: string,
    organizationSlug: string,
    res: Response,
  ): Promise<StreamExportResult>;

  exportWorkspaceDataInMemory(
    organizationId: string,
  ): Promise<WorkspaceExportData>;

  createDeletionJob(
    organizationId: string,
    organizationSlug: string,
    actorUserId: string,
    stripeSubscriptionId?: string | null,
    stripeCustomerId?: string | null,
  ): Promise<WorkspaceDeletionJob>;

  getDeletionJob(organizationId: string): Promise<WorkspaceDeletionJob | null>;

  claimDeletionJob(batchSize?: number): Promise<ClaimedWorkspaceDeletionJob[]>;

  advanceDeletionJob(
    jobId: string,
    leaseToken: string,
    newState: WorkspaceDeletionState,
    error?: string | null,
    storageDeleted?: number,
  ): Promise<boolean>;

  purgeWorkspaceAtomic(
    organizationId: string,
    actorUserId: string,
    confirmSlug: string,
    confirmationPhrase: string,
  ): Promise<{
    success: boolean;
    organization_id?: string;
    organization_name?: string;
    organization_slug?: string;
    code?: string;
    message?: string;
  }>;

  cleanStoragePrefix(
    organizationId: string,
  ): Promise<{ filesDeleted: number }>;
}

export const EXPORT_TABLE_NAMES: ExportTableName[] = [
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
];

function mapDeletionJobRow(row: any): WorkspaceDeletionJob {
  return {
    id: row.id,
    organizationId: row.organization_id,
    organizationSlug: row.organization_slug,
    actorUserId: row.actor_user_id,
    stripeSubscriptionId: row.stripe_subscription_id ?? null,
    stripeCustomerId: row.stripe_customer_id ?? null,
    state: row.state,
    leaseToken: row.lease_token,
    leaseExpiresAt: row.lease_expires_at ?? null,
    attempts: row.attempts ?? 0,
    lastError: row.last_error ?? null,
    storageObjectsDeleted: row.storage_objects_deleted ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Production Supabase implementation of WorkspaceStore.
 */
export class SupabaseWorkspaceStore implements WorkspaceStore {
  private client: SupabaseClient;

  constructor(client?: SupabaseClient, authToken?: string) {
    if (client) {
      this.client = client;
    } else {
      const created = authToken
        ? createServerSupabaseClient(getServerAuthConfig(), authToken)
        : createPrivilegedSupabaseClient(getServerAuthConfig());

      if (!created) {
        throw new Error("Failed to initialize Supabase client for workspace store.");
      }
      this.client = created;
    }
  }

  private getTableQuery(tableName: ExportTableName, organizationId: string) {
    switch (tableName) {
      case "organizations":
        return this.client.from("organizations").select("*").eq("id", organizationId);
      case "report_share_links":
        // Explicitly exclude token_hash to guarantee zero secret leakage
        return this.client
          .from("report_share_links")
          .select("id, organization_id, project_id, monitored_page_id, audit_run_id, audit_report_id, created_by_user_id, expires_at, revoked_at, created_at, last_accessed_at")
          .eq("organization_id", organizationId)
          .order("created_at", { ascending: true });
      case "integration_connections":
        // Explicitly exclude encrypted_credentials to guarantee zero secret leakage
        return this.client
          .from("integration_connections")
          .select("id, organization_id, project_id, provider, name, status, config, key_id, events, created_by_user_id, created_at, updated_at")
          .eq("organization_id", organizationId)
          .order("created_at", { ascending: true });
      case "api_keys":
        // Explicitly exclude key_hash to guarantee zero secret leakage
        return this.client
          .from("api_keys")
          .select("id, organization_id, name, key_prefix, scopes, created_by_user_id, revoked_by_user_id, expires_at, revoked_at, last_used_at, created_at, updated_at")
          .eq("organization_id", organizationId)
          .order("created_at", { ascending: true });
      default:
        return this.client
          .from(String(tableName))
          .select("*")
          .eq("organization_id", organizationId)
          .order("created_at", { ascending: true });
    }
  }

  async fetchTableBatch(
    tableName: ExportTableName,
    organizationId: string,
    offset: number,
    pageSize: number,
  ): Promise<any[]> {
    const query = this.getTableQuery(tableName, organizationId).range(
      offset,
      offset + pageSize - 1,
    );
    const { data, error } = await query;
    if (error) {
      throw new Error(`Failed to export table ${String(tableName)}: ${error.message}`);
    }
    return data || [];
  }

  async streamExportToResponse(
    organizationId: string,
    organizationSlug: string,
    res: Response,
  ): Promise<StreamExportResult> {
    const dateStr = new Date().toISOString().slice(0, 10);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="pagepilot-workspace-export-${organizationSlug}-${dateStr}.json"`,
    );
    res.setHeader("Transfer-Encoding", "chunked");

    res.write(`{\n  "schemaVersion": "${WORKSPACE_EXPORT_SCHEMA_VERSION}",\n`);
    res.write(`  "exportedAt": "${new Date().toISOString()}",\n`);
    res.write(`  "organizationId": ${JSON.stringify(organizationId)},\n`);
    res.write(
      `  "notice": "This export contains complete structured tenant workspace data and screenshot metadata/hashes. Binary screenshot image files are not bundled in this JSON archive.",\n`,
    );
    res.write(`  "tables": {\n`);

    let totalRecords = 0;
    const pageSize = 200;

    for (let t = 0; t < EXPORT_TABLE_NAMES.length; t++) {
      const tableName = EXPORT_TABLE_NAMES[t];
      res.write(`    "${String(tableName)}": [`);

      let tableRecordCount = 0;
      let offset = 0;

      while (true) {
        const rows = await this.fetchTableBatch(tableName, organizationId, offset, pageSize);
        if (rows.length === 0) break;

        for (let r = 0; r < rows.length; r++) {
          if (tableRecordCount > 0) {
            res.write(",\n      ");
          } else {
            res.write("\n      ");
          }
          res.write(JSON.stringify(rows[r]));
          tableRecordCount++;
          totalRecords++;
        }

        if (rows.length < pageSize) break;
        offset += pageSize;
      }

      if (tableRecordCount > 0) {
        res.write("\n    ]");
      } else {
        res.write("]");
      }

      if (t < EXPORT_TABLE_NAMES.length - 1) {
        res.write(",\n");
      } else {
        res.write("\n");
      }
    }

    res.write(`  }\n}\n`);
    res.end();

    return { recordCount: totalRecords, tablesExported: EXPORT_TABLE_NAMES.length };
  }

  async exportWorkspaceDataInMemory(
    organizationId: string,
  ): Promise<WorkspaceExportData> {
    const tables: Partial<WorkspaceExportTables> = {};

    for (const tableName of EXPORT_TABLE_NAMES) {
      const allRows: any[] = [];
      let offset = 0;
      const pageSize = 200;
      while (true) {
        const rows = await this.fetchTableBatch(tableName, organizationId, offset, pageSize);
        allRows.push(...rows);
        if (rows.length < pageSize) break;
        offset += pageSize;
      }
      (tables as any)[tableName] = allRows;
    }

    return {
      schemaVersion: WORKSPACE_EXPORT_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      organizationId,
      notice:
        "This export contains complete structured tenant workspace data and screenshot metadata/hashes. Binary screenshot image files are not bundled in this JSON archive.",
      tables: tables as WorkspaceExportTables,
    };
  }

  async createDeletionJob(
    organizationId: string,
    organizationSlug: string,
    actorUserId: string,
    stripeSubscriptionId?: string | null,
    stripeCustomerId?: string | null,
  ): Promise<WorkspaceDeletionJob> {
    const { data, error } = await this.client
      .from("workspace_deletion_jobs")
      .insert({
        organization_id: organizationId,
        organization_slug: organizationSlug,
        actor_user_id: actorUserId,
        stripe_subscription_id: stripeSubscriptionId ?? null,
        stripe_customer_id: stripeCustomerId ?? null,
        state: "pending",
      })
      .select()
      .single();

    if (error || !data) {
      throw new Error(`Failed to create workspace deletion job: ${error?.message}`);
    }

    return mapDeletionJobRow(data);
  }

  async getDeletionJob(organizationId: string): Promise<WorkspaceDeletionJob | null> {
    const { data, error } = await this.client
      .from("workspace_deletion_jobs")
      .select("*")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to query workspace deletion job: ${error.message}`);
    }

    return data ? mapDeletionJobRow(data) : null;
  }

  async claimDeletionJob(batchSize = 1): Promise<ClaimedWorkspaceDeletionJob[]> {
    const { data, error } = await this.client.rpc("claim_workspace_deletion_job", {
      p_batch_size: batchSize,
    });

    if (error) {
      throw new Error(`Failed to claim workspace deletion job: ${error.message}`);
    }

    return (data || []).map((row: any) => ({
      jobId: row.job_id,
      organizationId: row.organization_id,
      organizationSlug: row.organization_slug,
      actorUserId: row.actor_user_id,
      stripeSubscriptionId: row.stripe_subscription_id ?? null,
      stripeCustomerId: row.stripe_customer_id ?? null,
      state: row.state,
      leaseToken: row.lease_token,
      attempts: row.attempts,
    }));
  }

  async advanceDeletionJob(
    jobId: string,
    leaseToken: string,
    newState: WorkspaceDeletionState,
    error?: string | null,
    storageDeleted?: number,
  ): Promise<boolean> {
    const { data, error: rpcError } = await this.client.rpc("advance_workspace_deletion_job", {
      p_job_id: jobId,
      p_lease_token: leaseToken,
      p_new_state: newState,
      p_error: error ?? null,
      p_storage_deleted: storageDeleted ?? null,
    });

    if (rpcError) {
      throw new Error(`Failed to advance workspace deletion job: ${rpcError.message}`);
    }

    return Boolean(data);
  }

  async purgeWorkspaceAtomic(
    organizationId: string,
    actorUserId: string,
    confirmSlug: string,
    confirmationPhrase: string,
  ): Promise<{
    success: boolean;
    organization_id?: string;
    organization_name?: string;
    organization_slug?: string;
    code?: string;
    message?: string;
  }> {
    const { data, error } = await this.client.rpc("purge_workspace_atomic", {
      p_org_id: organizationId,
      p_actor_user_id: actorUserId,
      p_confirm_slug: confirmSlug,
      p_confirmation_phrase: confirmationPhrase,
    });

    if (error) {
      throw new Error(`Failed to purge workspace: ${error.message}`);
    }

    return data;
  }

  async cleanStoragePrefix(organizationId: string): Promise<{ filesDeleted: number }> {
    const prefix = `orgs/${organizationId}`;
    let totalDeleted = 0;

    try {
      const files: string[] = [];
      const queue: string[] = [prefix];

      while (queue.length > 0) {
        const currentFolder = queue.shift()!;
        let offset = 0;
        const limit = 100;

        while (true) {
          const { data, error } = await this.client.storage
            .from(SCREENSHOT_STORAGE_BUCKET)
            .list(currentFolder, { limit, offset });

          if (error || !data || data.length === 0) {
            break;
          }

          for (const item of data) {
            const itemPath = currentFolder ? `${currentFolder}/${item.name}` : item.name;
            if (item.id === null || !item.metadata) {
              queue.push(itemPath);
            } else {
              files.push(itemPath);
            }
          }

          if (data.length < limit) break;
          offset += limit;
        }
      }

      for (let i = 0; i < files.length; i += 100) {
        const chunk = files.slice(i, i + 100);
        const { error } = await this.client.storage
          .from(SCREENSHOT_STORAGE_BUCKET)
          .remove(chunk);

        if (error) {
          throw new Error(`Failed to delete storage files: ${error.message}`);
        }
        totalDeleted += chunk.length;
      }
    } catch (err: any) {
      console.warn(`[storage-clean] Error cleaning prefix ${prefix}: ${err?.message}`);
      throw err;
    }

    return { filesDeleted: totalDeleted };
  }
}

/**
 * In-memory Mock implementation for fast, isolated unit & integration testing.
 */
export class MockWorkspaceStore implements WorkspaceStore {
  public tablesData: Map<ExportTableName, Map<string, any[]>> = new Map();
  public deletionJobs: Map<string, WorkspaceDeletionJob> = new Map();
  public storageFiles: Set<string> = new Set();
  public purgeCalled = false;
  public storageCleanCalled = false;

  constructor() {
    for (const tableName of EXPORT_TABLE_NAMES) {
      this.tablesData.set(tableName, new Map());
    }
  }

  setTableRows(tableName: ExportTableName, orgId: string, rows: any[]) {
    if (!this.tablesData.has(tableName)) {
      this.tablesData.set(tableName, new Map());
    }
    this.tablesData.get(tableName)!.set(orgId, rows);
  }

  addStorageFile(path: string) {
    this.storageFiles.add(path);
  }

  async streamExportToResponse(
    organizationId: string,
    organizationSlug: string,
    res: Response,
  ): Promise<StreamExportResult> {
    const dateStr = new Date().toISOString().slice(0, 10);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="pagepilot-workspace-export-${organizationSlug}-${dateStr}.json"`,
    );
    res.setHeader("Transfer-Encoding", "chunked");

    res.write(`{\n  "schemaVersion": "${WORKSPACE_EXPORT_SCHEMA_VERSION}",\n`);
    res.write(`  "exportedAt": "${new Date().toISOString()}",\n`);
    res.write(`  "organizationId": ${JSON.stringify(organizationId)},\n`);
    res.write(
      `  "notice": "This export contains complete structured tenant workspace data and screenshot metadata/hashes. Binary screenshot image files are not bundled in this JSON archive.",\n`,
    );
    res.write(`  "tables": {\n`);

    let totalRecords = 0;

    for (let t = 0; t < EXPORT_TABLE_NAMES.length; t++) {
      const tableName = EXPORT_TABLE_NAMES[t];
      res.write(`    "${String(tableName)}": [`);

      const rows = this.getSanitizedRows(tableName, organizationId);
      for (let r = 0; r < rows.length; r++) {
        if (r > 0) {
          res.write(",\n      ");
        } else {
          res.write("\n      ");
        }
        res.write(JSON.stringify(rows[r]));
        totalRecords++;
      }

      if (rows.length > 0) {
        res.write("\n    ]");
      } else {
        res.write("]");
      }

      if (t < EXPORT_TABLE_NAMES.length - 1) {
        res.write(",\n");
      } else {
        res.write("\n");
      }
    }

    res.write(`  }\n}\n`);
    res.end();

    return { recordCount: totalRecords, tablesExported: EXPORT_TABLE_NAMES.length };
  }

  private getSanitizedRows(tableName: ExportTableName, organizationId: string): any[] {
    const rawRows = this.tablesData.get(tableName)?.get(organizationId) || [];
    if (tableName === "report_share_links") {
      return rawRows.map((row) => {
        const { token_hash, ...rest } = row;
        return rest;
      });
    }
    if (tableName === "integration_connections") {
      return rawRows.map((row) => {
        const { encrypted_credentials, ...rest } = row;
        return rest;
      });
    }
    return rawRows;
  }

  async exportWorkspaceDataInMemory(
    organizationId: string,
  ): Promise<WorkspaceExportData> {
    const tables: Partial<WorkspaceExportTables> = {};

    for (const tableName of EXPORT_TABLE_NAMES) {
      (tables as any)[tableName] = this.getSanitizedRows(tableName, organizationId);
    }

    return {
      schemaVersion: WORKSPACE_EXPORT_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      organizationId,
      notice:
        "This export contains complete structured tenant workspace data and screenshot metadata/hashes. Binary screenshot image files are not bundled in this JSON archive.",
      tables: tables as WorkspaceExportTables,
    };
  }

  async createDeletionJob(
    organizationId: string,
    organizationSlug: string,
    actorUserId: string,
    stripeSubscriptionId?: string | null,
    stripeCustomerId?: string | null,
  ): Promise<WorkspaceDeletionJob> {
    const id = `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const job: WorkspaceDeletionJob = {
      id,
      organizationId,
      organizationSlug,
      actorUserId,
      stripeSubscriptionId: stripeSubscriptionId ?? null,
      stripeCustomerId: stripeCustomerId ?? null,
      state: "pending",
      leaseToken: `token_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      leaseExpiresAt: null,
      attempts: 0,
      lastError: null,
      storageObjectsDeleted: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.deletionJobs.set(id, job);
    return job;
  }

  async getDeletionJob(organizationId: string): Promise<WorkspaceDeletionJob | null> {
    for (const job of Array.from(this.deletionJobs.values()).reverse()) {
      if (job.organizationId === organizationId) return job;
    }
    return null;
  }

  async claimDeletionJob(batchSize = 1): Promise<ClaimedWorkspaceDeletionJob[]> {
    const claimed: ClaimedWorkspaceDeletionJob[] = [];
    const now = Date.now();

    for (const job of this.deletionJobs.values()) {
      if (claimed.length >= batchSize) break;
      if (job.state === "completed" || job.state === "failed") continue;

      const leaseExpired = !job.leaseExpiresAt || new Date(job.leaseExpiresAt).getTime() <= now;
      if (leaseExpired) {
        const newLeaseToken = `token_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        job.leaseToken = newLeaseToken;
        job.leaseExpiresAt = new Date(now + 60000).toISOString();
        job.attempts += 1;
        job.updatedAt = new Date().toISOString();

        claimed.push({
          jobId: job.id,
          organizationId: job.organizationId,
          organizationSlug: job.organizationSlug,
          actorUserId: job.actorUserId,
          stripeSubscriptionId: job.stripeSubscriptionId,
          stripeCustomerId: job.stripeCustomerId,
          state: job.state,
          leaseToken: job.leaseToken,
          attempts: job.attempts,
        });
      }
    }

    return claimed;
  }

  async advanceDeletionJob(
    jobId: string,
    leaseToken: string,
    newState: WorkspaceDeletionState,
    error?: string | null,
    storageDeleted?: number,
  ): Promise<boolean> {
    const job = this.deletionJobs.get(jobId);
    if (!job) return false;

    // Strict lease fencing check
    if (job.leaseToken !== leaseToken) {
      return false; // Stale worker rejected!
    }

    job.state = newState;
    job.lastError = error ?? null;
    if (typeof storageDeleted === "number") {
      job.storageObjectsDeleted = storageDeleted;
    }
    job.leaseExpiresAt =
      newState === "completed" || newState === "failed"
        ? null
        : new Date(Date.now() + 60000).toISOString();
    job.updatedAt = new Date().toISOString();
    return true;
  }

  async purgeWorkspaceAtomic(
    organizationId: string,
    actorUserId: string,
    confirmSlug: string,
    confirmationPhrase: string,
  ): Promise<{
    success: boolean;
    organization_id?: string;
    organization_name?: string;
    organization_slug?: string;
    code?: string;
    message?: string;
  }> {
    if (confirmationPhrase !== "DELETE WORKSPACE") {
      throw new Error(`Invalid confirmation phrase: expected "DELETE WORKSPACE", got "${confirmationPhrase}"`);
    }

    const orgRows = this.tablesData.get("organizations")?.get(organizationId);
    const org = orgRows?.[0];
    if (!org) {
      return {
        success: false,
        code: "WORKSPACE_NOT_FOUND",
        message: "Workspace not found or already deleted.",
      };
    }

    // Verify owner membership
    const memberships = this.tablesData.get("memberships")?.get(organizationId) || [];
    const isOwner = memberships.some(
      (m) => m.user_id === actorUserId && m.role === "owner",
    );
    if (!isOwner) {
      throw new Error(`Unauthorized: actor ${actorUserId} is not an owner of organization ${organizationId}`);
    }

    if (org.slug !== confirmSlug) {
      throw new Error(`Confirmation slug mismatch: expected ${org.slug}, got ${confirmSlug}`);
    }

    this.purgeCalled = true;

    // Purge all 25 tenant tables for this organization
    for (const tableName of EXPORT_TABLE_NAMES) {
      this.tablesData.get(tableName)?.delete(organizationId);
    }

    return {
      success: true,
      organization_id: organizationId,
      organization_name: org.name,
      organization_slug: org.slug,
    };
  }

  async cleanStoragePrefix(organizationId: string): Promise<{ filesDeleted: number }> {
    this.storageCleanCalled = true;
    const prefix = `orgs/${organizationId}/`;
    let count = 0;

    for (const file of Array.from(this.storageFiles)) {
      if (file.startsWith(prefix)) {
        this.storageFiles.delete(file);
        count++;
      }
    }

    return { filesDeleted: count };
  }
}
