import type {
  AuditLogAction,
  AuditLogQuery,
  TenantAuditLog,
  TenantAuditLogOutboxEntry,
} from "@pagepilot/contracts";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createPrivilegedSupabaseClient } from "../auth/supabase-server.js";

export interface LogAuditEventInput {
  organizationId: string;
  actorUserId?: string | null;
  actorRole?: "owner" | "admin" | "member" | "viewer" | "system" | null;
  action: AuditLogAction;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdAt?: string;
}

export interface AuditLogsStore {
  log(entry: LogAuditEventInput): Promise<TenantAuditLog>;
  queueOutbox(entry: LogAuditEventInput, errorMessage?: string): Promise<TenantAuditLogOutboxEntry>;
  claimOutboxEvents(batchSize: number): Promise<TenantAuditLogOutboxEntry[]>;
  finalizeOutboxEvent(id: string, success: boolean, errorMessage?: string): Promise<void>;
  query(orgId: string, filter: AuditLogQuery): Promise<{ logs: TenantAuditLog[]; total: number }>;
}

/**
 * Production Supabase implementation of AuditLogsStore.
 * All writes execute strictly server-side using service-role credentials.
 */
export class SupabaseAuditLogsStore implements AuditLogsStore {
  private client: SupabaseClient;

  constructor(client?: SupabaseClient) {
    if (client) {
      this.client = client;
    } else {
      const priv = createPrivilegedSupabaseClient();
      if (!priv) {
        throw new Error("Privileged Supabase client is not configured for audit logging.");
      }
      this.client = priv;
    }
  }

  async log(entry: LogAuditEventInput): Promise<TenantAuditLog> {
    const row = {
      organization_id: entry.organizationId,
      actor_user_id: entry.actorUserId ?? null,
      actor_role: entry.actorRole ?? null,
      action: entry.action,
      entity_type: entry.entityType,
      entity_id: entry.entityId ?? null,
      details: entry.details ?? {},
      ip_address: entry.ipAddress ?? null,
      user_agent: entry.userAgent ?? null,
      created_at: entry.createdAt ?? new Date().toISOString(),
    };

    const { data, error } = await this.client
      .from("tenant_audit_logs")
      .insert(row)
      .select()
      .single();

    if (error || !data) {
      throw new Error(`Failed to insert tenant audit log: ${error?.message ?? "Unknown error"}`);
    }

    return data as TenantAuditLog;
  }

  async queueOutbox(entry: LogAuditEventInput, errorMessage?: string): Promise<TenantAuditLogOutboxEntry> {
    const row = {
      organization_id: entry.organizationId,
      payload: {
        organizationId: entry.organizationId,
        actorUserId: entry.actorUserId ?? null,
        actorRole: entry.actorRole ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        details: entry.details ?? {},
        ipAddress: entry.ipAddress ?? null,
        userAgent: entry.userAgent ?? null,
        createdAt: entry.createdAt ?? new Date().toISOString(),
      },
      attempts: 0,
      last_error: errorMessage ?? null,
      next_retry_at: new Date().toISOString(),
      status: "pending",
    };

    const { data, error } = await this.client
      .from("tenant_audit_log_outbox")
      .insert(row)
      .select()
      .single();

    if (error || !data) {
      throw new Error(`Failed to queue audit log to outbox: ${error?.message ?? "Unknown error"}`);
    }

    return data as TenantAuditLogOutboxEntry;
  }

  async claimOutboxEvents(batchSize: number = 10): Promise<TenantAuditLogOutboxEntry[]> {
    const { data, error } = await this.client.rpc("claim_audit_log_outbox_events", {
      p_batch_size: batchSize,
    });

    if (error) {
      throw new Error(`Failed to claim audit log outbox events: ${error.message}`);
    }

    return (data ?? []) as TenantAuditLogOutboxEntry[];
  }

  async finalizeOutboxEvent(id: string, success: boolean, errorMessage?: string): Promise<void> {
    if (success) {
      // Event successfully persisted to tenant_audit_logs, remove from outbox
      const { error } = await this.client.from("tenant_audit_log_outbox").delete().eq("id", id);
      if (error) {
        console.warn(`[audit-store] Failed to delete finalized outbox event ${id}:`, error.message);
      }
    } else {
      // Failed retry: back off by 30 seconds * attempts
      const nextRetry = new Date(Date.now() + 30000).toISOString();
      await this.client
        .from("tenant_audit_log_outbox")
        .update({
          status: "pending",
          last_error: errorMessage ?? "Unknown drain error",
          next_retry_at: nextRetry,
          updated_at: new Date().toISOString(),
        })
        .eq("id", id);
    }
  }

  async query(
    orgId: string,
    filter: AuditLogQuery,
  ): Promise<{ logs: TenantAuditLog[]; total: number }> {
    let query = this.client
      .from("tenant_audit_logs")
      .select("*", { count: "exact" })
      .eq("organization_id", orgId)
      .order("created_at", { ascending: false });

    if (filter.action) {
      query = query.eq("action", filter.action);
    }
    if (filter.entityType) {
      query = query.eq("entity_type", filter.entityType);
    }
    if (filter.startDate) {
      query = query.gte("created_at", filter.startDate);
    }
    if (filter.endDate) {
      query = query.lte("created_at", filter.endDate);
    }

    const offset = filter.offset ?? 0;
    const limit = filter.limit ?? 50;
    query = query.range(offset, offset + limit - 1);

    const { data, error, count } = await query;
    if (error) {
      throw new Error(`Failed to query tenant audit logs: ${error.message}`);
    }

    return {
      logs: (data ?? []) as TenantAuditLog[],
      total: count ?? 0,
    };
  }
}

/**
 * Deterministic In-Memory implementation of AuditLogsStore for fast, isolated unit and integration tests.
 */
export class InMemoryAuditLogsStore implements AuditLogsStore {
  public logs: TenantAuditLog[] = [];
  public outbox: TenantAuditLogOutboxEntry[] = [];
  public shouldFailPrimaryLog = false;
  public shouldFailOutboxQueue = false;

  async log(entry: LogAuditEventInput): Promise<TenantAuditLog> {
    if (this.shouldFailPrimaryLog) {
      throw new Error("Simulated primary database connection failure during audit log insert.");
    }

    const record: TenantAuditLog = {
      id: crypto.randomUUID(),
      organization_id: entry.organizationId,
      actor_user_id: entry.actorUserId ?? null,
      actor_role: entry.actorRole ?? null,
      action: entry.action,
      entity_type: entry.entityType,
      entity_id: entry.entityId ?? null,
      details: entry.details ?? {},
      ip_address: entry.ipAddress ?? null,
      user_agent: entry.userAgent ?? null,
      created_at: entry.createdAt ?? new Date().toISOString(),
    };

    this.logs.push(record);
    return record;
  }

  async queueOutbox(entry: LogAuditEventInput, errorMessage?: string): Promise<TenantAuditLogOutboxEntry> {
    if (this.shouldFailOutboxQueue) {
      throw new Error("Simulated outbox storage failure.");
    }

    const outboxEntry: TenantAuditLogOutboxEntry = {
      id: crypto.randomUUID(),
      organization_id: entry.organizationId,
      payload: {
        organizationId: entry.organizationId,
        actorUserId: entry.actorUserId ?? null,
        actorRole: entry.actorRole ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        details: entry.details ?? {},
        ipAddress: entry.ipAddress ?? null,
        userAgent: entry.userAgent ?? null,
        createdAt: entry.createdAt ?? new Date().toISOString(),
      },
      attempts: 0,
      last_error: errorMessage ?? null,
      next_retry_at: new Date().toISOString(),
      status: "pending",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    this.outbox.push(outboxEntry);
    return outboxEntry;
  }

  async claimOutboxEvents(batchSize: number = 10): Promise<TenantAuditLogOutboxEntry[]> {
    const now = Date.now();
    const available = this.outbox.filter(
      (e) => e.status === "pending" && new Date(e.next_retry_at).getTime() <= now,
    );

    const claimed = available.slice(0, batchSize);
    for (const item of claimed) {
      item.status = "processing";
      item.attempts += 1;
      item.updated_at = new Date().toISOString();
    }
    return claimed;
  }

  async finalizeOutboxEvent(id: string, success: boolean, errorMessage?: string): Promise<void> {
    const index = this.outbox.findIndex((e) => e.id === id);
    if (index === -1) return;

    if (success) {
      this.outbox.splice(index, 1);
    } else {
      const item = this.outbox[index]!;
      item.status = "pending";
      item.last_error = errorMessage ?? "Failed to drain";
      item.next_retry_at = new Date(Date.now() + 30000).toISOString();
      item.updated_at = new Date().toISOString();
    }
  }

  async query(
    orgId: string,
    filter: AuditLogQuery,
  ): Promise<{ logs: TenantAuditLog[]; total: number }> {
    let filtered = this.logs.filter((l) => l.organization_id === orgId);

    if (filter.action) {
      filtered = filtered.filter((l) => l.action === filter.action);
    }
    if (filter.entityType) {
      filtered = filtered.filter((l) => l.entity_type === filter.entityType);
    }
    if (filter.startDate) {
      const startMs = new Date(filter.startDate).getTime();
      filtered = filtered.filter((l) => new Date(l.created_at).getTime() >= startMs);
    }
    if (filter.endDate) {
      const endMs = new Date(filter.endDate).getTime();
      filtered = filtered.filter((l) => new Date(l.created_at).getTime() <= endMs);
    }

    filtered.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    const total = filtered.length;
    const offset = filter.offset ?? 0;
    const limit = filter.limit ?? 50;
    const page = filtered.slice(offset, offset + limit);

    return { logs: page, total };
  }
}
