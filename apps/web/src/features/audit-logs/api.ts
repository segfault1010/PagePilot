import type {
  AuditLogAction,
  AuditLogListResponse,
} from "@pagepilot/contracts";
import { getSupabaseClient } from "../auth/supabase-client.js";

export class AuditLogApiClientError extends Error {
  public code: string;
  public status: number;

  constructor(message: string, code: string = "AUDIT_LOG_ERROR", status: number = 400) {
    super(message);
    this.name = "AuditLogApiClientError";
    this.code = code;
    this.status = status;
  }
}

async function getAuthHeaders(): Promise<HeadersInit> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new AuditLogApiClientError(
      "Supabase client is not available.",
      "UNAUTHENTICATED",
      401,
    );
  }
  const session = (await supabase.auth.getSession()).data.session;
  if (!session?.access_token) {
    throw new AuditLogApiClientError(
      "You must be signed in to access audit logs.",
      "UNAUTHENTICATED",
      401,
    );
  }
  return {
    Authorization: `Bearer ${session.access_token}`,
    "Content-Type": "application/json",
  };
}

export async function fetchAuditLogs(query?: {
  action?: AuditLogAction;
  entityType?: string;
  actorUserId?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
  offset?: number;
}): Promise<AuditLogListResponse> {
  const headers = await getAuthHeaders();
  const searchParams = new URLSearchParams();
  if (query?.action) searchParams.set("action", query.action);
  if (query?.entityType) searchParams.set("entityType", query.entityType);
  if (query?.actorUserId) searchParams.set("actorUserId", query.actorUserId);
  if (query?.startDate) searchParams.set("startDate", query.startDate);
  if (query?.endDate) searchParams.set("endDate", query.endDate);
  if (query?.limit !== undefined) searchParams.set("limit", String(query.limit));
  if (query?.offset !== undefined) searchParams.set("offset", String(query.offset));

  const url = `/api/workspace/audit-logs${searchParams.toString() ? `?${searchParams.toString()}` : ""}`;
  const res = await fetch(url, {
    method: "GET",
    headers,
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new AuditLogApiClientError(
      body.error?.message || "Failed to load audit logs.",
      body.error?.code || "AUDIT_LOG_ERROR",
      res.status,
    );
  }

  return body;
}

export async function downloadAuditLogsCsv(query?: {
  action?: AuditLogAction;
  entityType?: string;
  actorUserId?: string;
  startDate?: string;
  endDate?: string;
}): Promise<void> {
  const supabase = getSupabaseClient();
  const session = (await supabase?.auth.getSession())?.data.session;
  if (!session?.access_token) {
    throw new AuditLogApiClientError(
      "You must be signed in to download audit logs.",
      "UNAUTHENTICATED",
      401,
    );
  }

  const searchParams = new URLSearchParams();
  searchParams.set("format", "csv");
  if (query?.action) searchParams.set("action", query.action);
  if (query?.entityType) searchParams.set("entityType", query.entityType);
  if (query?.actorUserId) searchParams.set("actorUserId", query.actorUserId);
  if (query?.startDate) searchParams.set("startDate", query.startDate);
  if (query?.endDate) searchParams.set("endDate", query.endDate);

  const url = `/api/workspace/audit-logs?${searchParams.toString()}`;
  const res = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${session.access_token}`,
    },
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new AuditLogApiClientError(
      body.error?.message || "Failed to download audit logs CSV.",
      body.error?.code || "AUDIT_LOG_ERROR",
      res.status,
    );
  }

  const blob = await res.blob();
  const downloadUrl = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = downloadUrl;
  a.download = `tenant-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(downloadUrl);
}
