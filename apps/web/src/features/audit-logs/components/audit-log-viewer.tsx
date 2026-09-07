import { useEffect, useState } from "react";
import type { AuditLogAction, Role, TenantAuditLog } from "@pagepilot/contracts";
import { AUDIT_LOG_ACTIONS } from "@pagepilot/contracts";
import { downloadAuditLogsCsv, fetchAuditLogs } from "../api";

export interface AuditLogViewerProps {
  userRole: Role;
}

const PAGE_SIZE = 15;

export function AuditLogViewer({ userRole }: AuditLogViewerProps) {
  const [logs, setLogs] = useState<TenantAuditLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [selectedAction, setSelectedAction] = useState<AuditLogAction | "">("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inspectLog, setInspectLog] = useState<TenantAuditLog | null>(null);

  const isAuthorized = userRole === "owner" || userRole === "admin";

  const loadLogs = async (targetPage = page) => {
    if (!isAuthorized) return;
    setIsLoading(true);
    setError(null);
    try {
      const offset = (targetPage - 1) * PAGE_SIZE;
      const res = await fetchAuditLogs({
        action: selectedAction || undefined,
        startDate: startDate ? new Date(startDate).toISOString() : undefined,
        endDate: endDate ? new Date(endDate).toISOString() : undefined,
        limit: PAGE_SIZE,
        offset,
      });
      setLogs(res.logs);
      setTotal(res.total);
      setPage(targetPage);
    } catch (err: any) {
      console.error("[audit-log-viewer] fetch error:", err);
      setError(err.message || "Failed to load audit logs.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isAuthorized) {
      void loadLogs(1);
    }
  }, [userRole, selectedAction, startDate, endDate]);

  const handleExportCsv = async () => {
    setIsExporting(true);
    setError(null);
    try {
      await downloadAuditLogsCsv({
        action: selectedAction || undefined,
        startDate: startDate ? new Date(startDate).toISOString() : undefined,
        endDate: endDate ? new Date(endDate).toISOString() : undefined,
      });
    } catch (err: any) {
      console.error("[audit-log-viewer] export error:", err);
      setError(err.message || "Failed to export audit logs to CSV.");
    } finally {
      setIsExporting(false);
    }
  };

  if (!isAuthorized) {
    return (
      <div
        data-testid="audit-logs-unauthorized"
        className="flex flex-col items-center justify-center rounded-2xl border border-neutral-800 bg-neutral-900/30 p-12 text-center"
      >
        <div className="flex h-12 w-12 items-center justify-center rounded-full border border-neutral-800 bg-neutral-950 text-neutral-400">
          <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m0 0v2m0-2h2m-2 0H10m4-9V5a2 2 0 00-2-2H8a2 2 0 00-2 2v2m12 0H4v14a2 2 0 002 2h12a2 2 0 002-2V7z" />
          </svg>
        </div>
        <h3 className="mt-4 text-sm font-semibold text-neutral-200">Restricted Security Resource</h3>
        <p className="mt-1.5 max-w-sm text-xs text-neutral-400">
          Tenant audit logs and compliance history require Workspace Owner or Administrator privileges.
        </p>
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-6" data-testid="audit-log-viewer">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 border-b border-neutral-800/80 pb-5 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold text-neutral-100">Audit Logs & Compliance</h2>
            <span className="rounded-full border border-neutral-800 bg-neutral-900 px-2 py-0.5 text-[10px] font-mono text-neutral-400">
              Immutable
            </span>
          </div>
          <p className="mt-1 text-xs text-neutral-400">
            Append-only record of workspace events, role changes, and security operations.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadLogs(page)}
            disabled={isLoading}
            className="rounded-lg border border-neutral-800 bg-neutral-900/60 px-3 py-1.5 text-xs font-medium text-neutral-300 transition hover:bg-neutral-800 disabled:opacity-50"
          >
            {isLoading ? "Refreshing..." : "Refresh"}
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={isExporting || total === 0}
            className="flex items-center gap-1.5 rounded-lg border border-neutral-700 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200 disabled:opacity-50"
          >
            <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
            <span>{isExporting ? "Exporting..." : "Export CSV"}</span>
          </button>
        </div>
      </div>

      {/* Error alert */}
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-xl border border-red-900/50 bg-red-950/40 p-4 text-xs text-red-300"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="rounded px-2 py-0.5 text-red-400 hover:text-red-200"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-neutral-800/60 bg-neutral-900/30 p-4 sm:grid-cols-3">
        <div>
          <label htmlFor="action-filter" className="block text-[11px] font-medium text-neutral-400">
            Action Type
          </label>
          <select
            id="action-filter"
            aria-label="Filter by action type"
            value={selectedAction}
            onChange={(e) => setSelectedAction(e.target.value as AuditLogAction | "")}
            className="mt-1.5 w-full rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-1.5 text-xs text-neutral-200 focus:border-neutral-600 focus:outline-none"
          >
            <option value="">All Actions</option>
            {AUDIT_LOG_ACTIONS.map((action) => (
              <option key={action} value={action}>
                {action}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="start-date-filter" className="block text-[11px] font-medium text-neutral-400">
            From Date
          </label>
          <input
            id="start-date-filter"
            type="date"
            aria-label="Filter from date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-1.5 text-xs text-neutral-200 focus:border-neutral-600 focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="end-date-filter" className="block text-[11px] font-medium text-neutral-400">
            To Date
          </label>
          <input
            id="end-date-filter"
            type="date"
            aria-label="Filter to date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-1.5 text-xs text-neutral-200 focus:border-neutral-600 focus:outline-none"
          />
        </div>
      </div>

      {/* Logs Table */}
      <div className="overflow-hidden rounded-xl border border-neutral-800 bg-neutral-950">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-neutral-800 bg-neutral-900/50 text-[11px] uppercase tracking-wider text-neutral-400">
              <tr>
                <th className="px-4 py-3 font-semibold">Timestamp</th>
                <th className="px-4 py-3 font-semibold">Action</th>
                <th className="px-4 py-3 font-semibold">Actor</th>
                <th className="px-4 py-3 font-semibold">Entity</th>
                <th className="px-4 py-3 font-semibold">Client</th>
                <th className="px-4 py-3 text-right font-semibold">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-800/60 font-mono">
              {isLoading && logs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-xs text-neutral-500 font-sans">
                    Loading audit trail...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-xs text-neutral-500 font-sans">
                    No audit records found matching your filters.
                  </td>
                </tr>
              ) : (
                logs.map((log) => {
                  const isNegative =
                    log.action.includes("deleted") ||
                    log.action.includes("removed") ||
                    log.action.includes("revoked");
                  const isCreate =
                    log.action.includes("created") || log.action.includes("invited");

                  return (
                    <tr key={log.id} className="hover:bg-neutral-900/40 transition">
                      <td className="whitespace-nowrap px-4 py-3 text-[11px] text-neutral-400 font-sans">
                        {new Date(log.created_at).toLocaleString()}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`inline-flex rounded px-2 py-0.5 text-[11px] font-medium font-mono ${
                            isNegative
                              ? "bg-red-950/60 text-red-400 border border-red-900/40"
                              : isCreate
                              ? "bg-emerald-950/60 text-emerald-400 border border-emerald-900/40"
                              : "bg-neutral-800/80 text-neutral-300 border border-neutral-700/50"
                          }`}
                        >
                          {log.action}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-neutral-300 font-sans">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-neutral-900 px-1.5 py-0.5 text-[10px] uppercase text-neutral-400 border border-neutral-800">
                            {log.actor_role ?? "system"}
                          </span>
                          <span className="text-[11px] text-neutral-400 truncate max-w-[120px]" title={log.actor_user_id ?? "System"}>
                            {log.actor_user_id ? log.actor_user_id.slice(0, 8) + "..." : "system"}
                          </span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-[11px] text-neutral-300 font-mono">
                        <span className="text-neutral-400">{log.entity_type}</span>
                        {log.entity_id && (
                          <span className="ml-1 text-neutral-500" title={log.entity_id}>
                            ({log.entity_id.slice(0, 8)})
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-[11px] text-neutral-400 font-sans">
                        {log.ip_address ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-sans">
                        <button
                          type="button"
                          onClick={() => setInspectLog(log)}
                          className="rounded px-2 py-1 text-xs text-neutral-400 hover:bg-neutral-900 hover:text-neutral-200 transition"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Bar */}
        {total > 0 && (
          <div className="flex items-center justify-between border-t border-neutral-800 px-4 py-3 text-xs text-neutral-400 font-sans">
            <div>
              Showing <span className="text-neutral-200">{logs.length}</span> of{" "}
              <span className="text-neutral-200">{total}</span> records
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void loadLogs(page - 1)}
                disabled={page <= 1 || isLoading}
                className="rounded border border-neutral-800 px-2.5 py-1 text-xs text-neutral-300 hover:bg-neutral-900 disabled:opacity-40"
              >
                Previous
              </button>
              <span className="text-[11px] text-neutral-500">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                onClick={() => void loadLogs(page + 1)}
                disabled={page >= totalPages || isLoading}
                className="rounded border border-neutral-800 px-2.5 py-1 text-xs text-neutral-300 hover:bg-neutral-900 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Details Inspector Modal */}
      {inspectLog && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-lg rounded-2xl border border-neutral-800 bg-neutral-950 p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-neutral-100">Audit Record Details</h3>
                <p className="text-[11px] font-mono text-neutral-400">{inspectLog.id}</p>
              </div>
              <button
                type="button"
                onClick={() => setInspectLog(null)}
                className="rounded p-1 text-neutral-400 hover:bg-neutral-900 hover:text-neutral-200"
              >
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <span className="text-neutral-500">Action:</span>{" "}
                  <span className="font-mono text-neutral-200">{inspectLog.action}</span>
                </div>
                <div>
                  <span className="text-neutral-500">Actor Role:</span>{" "}
                  <span className="text-neutral-200">{inspectLog.actor_role ?? "system"}</span>
                </div>
                <div>
                  <span className="text-neutral-500">Entity:</span>{" "}
                  <span className="font-mono text-neutral-200">
                    {inspectLog.entity_type} {inspectLog.entity_id ? `(${inspectLog.entity_id})` : ""}
                  </span>
                </div>
                <div>
                  <span className="text-neutral-500">Timestamp:</span>{" "}
                  <span className="text-neutral-200">
                    {new Date(inspectLog.created_at).toISOString()}
                  </span>
                </div>
              </div>

              <div>
                <div className="text-[11px] font-medium text-neutral-400 mb-1">Sanitized Metadata & Payload:</div>
                <pre className="max-h-60 overflow-auto rounded-lg border border-neutral-900 bg-neutral-900/40 p-3 font-mono text-[11px] text-neutral-300">
                  {JSON.stringify(inspectLog.details, null, 2)}
                </pre>
              </div>

              {inspectLog.user_agent && (
                <div className="text-[10px] text-neutral-500 truncate" title={inspectLog.user_agent}>
                  User Agent: {inspectLog.user_agent}
                </div>
              )}
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setInspectLog(null)}
                className="rounded-lg bg-neutral-800 px-3.5 py-1.5 text-xs font-medium text-neutral-200 hover:bg-neutral-700 transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
