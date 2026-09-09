import type {
  DeleteWorkspaceRequest,
  DeleteWorkspaceResponse,
  WorkspaceDeletionJob,
} from "@pagepilot/contracts";
import { getSupabaseClient } from "../auth/supabase-client.js";

export class PrivacyApiClientError extends Error {
  public code: string;
  public status: number;

  constructor(message: string, code: string = "PRIVACY_ERROR", status: number = 400) {
    super(message);
    this.name = "PrivacyApiClientError";
    this.code = code;
    this.status = status;
  }
}

async function getAuthToken(): Promise<string> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new PrivacyApiClientError(
      "Supabase client is not available.",
      "UNAUTHENTICATED",
      401,
    );
  }
  const session = (await supabase.auth.getSession()).data.session;
  if (!session?.access_token) {
    throw new PrivacyApiClientError(
      "You must be signed in to perform this action.",
      "UNAUTHENTICATED",
      401,
    );
  }
  return session.access_token;
}

/**
 * Initiates streaming download of the full workspace JSON export archive.
 */
export async function downloadWorkspaceExport(organizationSlug: string): Promise<void> {
  const token = await getAuthToken();
  const res = await fetch("/api/workspace/export", {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new PrivacyApiClientError(
      body.error?.message || "Failed to download workspace export.",
      body.error?.code || "EXPORT_FAILED",
      res.status,
    );
  }

  const blob = await res.blob();
  const contentDisposition = res.headers.get("content-disposition");
  let filename = `pagepilot-workspace-export-${organizationSlug}-${new Date().toISOString().slice(0, 10)}.json`;
  if (contentDisposition) {
    const match = contentDisposition.match(/filename="?([^";]+)"?/);
    if (match?.[1]) {
      filename = match[1];
    }
  }

  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.URL.revokeObjectURL(url);
}

/**
 * Requests irreversible workspace deletion by the organization owner.
 */
export async function deleteWorkspace(
  params: DeleteWorkspaceRequest,
): Promise<DeleteWorkspaceResponse> {
  const token = await getAuthToken();
  const res = await fetch("/api/workspace", {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(params),
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new PrivacyApiClientError(
      body.error?.message || "Failed to delete workspace.",
      body.error?.code || "DELETION_FAILED",
      res.status,
    );
  }

  return body;
}

/**
 * Checks the status of an ongoing or completed workspace deletion job.
 */
export async function getDeletionStatus(): Promise<{ job: WorkspaceDeletionJob | null }> {
  const token = await getAuthToken();
  const res = await fetch("/api/workspace/deletion-status", {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new PrivacyApiClientError(
      body.error?.message || "Failed to check deletion status.",
      body.error?.code || "STATUS_CHECK_FAILED",
      res.status,
    );
  }

  return body;
}
