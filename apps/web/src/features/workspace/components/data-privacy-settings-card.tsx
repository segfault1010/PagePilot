import { useState } from "react";
import type { Role } from "@pagepilot/contracts";
import { downloadWorkspaceExport, PrivacyApiClientError } from "../privacy-api.js";
import { DeleteWorkspaceModal } from "./delete-workspace-modal.js";

export interface DataPrivacySettingsCardProps {
  organizationSlug: string;
  organizationName: string;
  userRole: Role;
  onWorkspaceDeleted: () => void;
}

export function DataPrivacySettingsCard({
  organizationSlug,
  organizationName,
  userRole,
  onWorkspaceDeleted,
}: DataPrivacySettingsCardProps) {
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);

  const canExport = userRole === "owner" || userRole === "admin";
  const canDelete = userRole === "owner";

  async function handleExport() {
    if (!canExport || isExporting) return;

    setIsExporting(true);
    setExportError(null);
    setExportSuccess(false);

    try {
      await downloadWorkspaceExport(organizationSlug);
      setExportSuccess(true);
      setTimeout(() => setExportSuccess(false), 5000);
    } catch (err: any) {
      if (err instanceof PrivacyApiClientError) {
        setExportError(err.message);
      } else {
        setExportError(err?.message || "Failed to download workspace export.");
      }
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div>
        <h1 className="text-xl font-bold text-neutral-100">Data & Privacy</h1>
        <p className="mt-1 text-xs text-neutral-400">
          Manage workspace data portability, GDPR compliance workflows, and account erasure.
        </p>
      </div>

      {/* Section 1: Data Export */}
      <section
        aria-labelledby="export-heading"
        className="rounded-2xl border border-neutral-800 bg-neutral-900/40 p-6 backdrop-blur-sm"
      >
        <div className="flex items-start justify-between">
          <div>
            <h2 id="export-heading" className="text-sm font-semibold text-neutral-200">
              Workspace Data Export
            </h2>
            <p className="mt-1 text-xs text-neutral-400 leading-relaxed max-w-2xl">
              Export a complete structured JSON archive containing all 25 tenant-owned tables,
              including projects, monitored pages, historical audit reports, score snapshots,
              findings, work items, and screenshot metadata. This feature supports GDPR Article 20
              data portability workflows.
            </p>
            <div className="mt-3 rounded-lg border border-neutral-800 bg-neutral-950/60 p-3 text-[11px] text-neutral-400">
              <span className="font-semibold text-neutral-300">Notice: </span>
              This export contains complete structured tenant workspace data and screenshot
              metadata/hashes. Binary screenshot image files are not bundled in this JSON archive.
            </div>
          </div>
        </div>

        {exportError && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-red-900/50 bg-red-950/40 p-3 text-xs text-red-300"
          >
            {exportError}
          </div>
        )}

        {exportSuccess && (
          <div
            role="status"
            className="mt-4 rounded-xl border border-emerald-900/50 bg-emerald-950/40 p-3 text-xs text-emerald-300"
          >
            Workspace export archive downloaded successfully.
          </div>
        )}

        <div className="mt-6 flex items-center justify-between pt-4 border-t border-neutral-800/80">
          <div className="text-[11px] text-neutral-500">
            {canExport
              ? "Exports are streamed directly from PostgreSQL in chunked JSON format."
              : "Requires Owner or Admin role to export workspace data."}
          </div>
          <button
            type="button"
            onClick={handleExport}
            disabled={!canExport || isExporting}
            className="inline-flex items-center gap-2 rounded-lg bg-neutral-100 px-4 py-2 text-xs font-semibold text-neutral-950 shadow-sm hover:bg-neutral-200 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {isExporting ? (
              <>
                <svg
                  className="h-3.5 w-3.5 animate-spin text-neutral-950"
                  fill="none"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                  />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                  />
                </svg>
                Streaming Archive...
              </>
            ) : (
              <>
                <svg
                  className="h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
                  />
                </svg>
                Download Export Archive (.json)
              </>
            )}
          </button>
        </div>
      </section>

      {/* Section 2: Privacy Standards */}
      <section
        aria-labelledby="compliance-heading"
        className="rounded-2xl border border-neutral-800 bg-neutral-900/40 p-6 backdrop-blur-sm"
      >
        <h2 id="compliance-heading" className="text-sm font-semibold text-neutral-200">
          Privacy & Security Standards
        </h2>
        <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-left">
          <div className="rounded-xl border border-neutral-800/80 bg-neutral-950/40 p-4">
            <h3 className="text-xs font-semibold text-neutral-300">Strict Tenant Isolation</h3>
            <p className="mt-1 text-[11px] text-neutral-400 leading-relaxed">
              Forced Row Level Security (RLS) on all 28 database tables ensures cross-tenant data is
              strictly segregated at the PostgreSQL storage layer.
            </p>
          </div>
          <div className="rounded-xl border border-neutral-800/80 bg-neutral-950/40 p-4">
            <h3 className="text-xs font-semibold text-neutral-300">Secret Protection</h3>
            <p className="mt-1 text-[11px] text-neutral-400 leading-relaxed">
              Export archives explicitly strip credential tokens, API key secrets, and share hashes.
              Zero secrets or service-role keys are exposed to client environments.
            </p>
          </div>
          <div className="rounded-xl border border-neutral-800/80 bg-neutral-950/40 p-4">
            <h3 className="text-xs font-semibold text-neutral-300">90-Day Evidence Retention</h3>
            <p className="mt-1 text-[11px] text-neutral-400 leading-relaxed">
              Compact normalized signals and immutable audit reports are preserved for 90 days. Raw
              HTML payloads are never retained.
            </p>
          </div>
        </div>
      </section>

      {/* Section 3: Danger Zone */}
      <section
        aria-labelledby="danger-zone-heading"
        className="rounded-2xl border border-red-900/40 bg-red-950/10 p-6 backdrop-blur-sm"
      >
        <div className="flex items-start justify-between">
          <div>
            <h2 id="danger-zone-heading" className="text-sm font-semibold text-red-300">
              Danger Zone: Workspace Erasure
            </h2>
            <p className="mt-1 text-xs text-neutral-400 leading-relaxed max-w-2xl">
              Permanently delete this workspace and all associated resources. This supports GDPR
              Article 17 right to erasure workflows. All database records across 25 tenant tables,
              historical evidence, and Supabase Storage screenshot files will be permanently purged.
              Commercial subscriptions will be canceled immediately with Stripe.
            </p>
          </div>
          {!canDelete && (
            <span className="rounded-full border border-neutral-800 bg-neutral-900 px-2.5 py-1 text-[10px] font-medium text-neutral-400">
              Owner permissions required
            </span>
          )}
        </div>

        <div className="mt-6 flex items-center justify-between pt-4 border-t border-red-900/30">
          <div className="text-[11px] text-neutral-500">
            This action cannot be undone. Workspace recovery is impossible once finalized.
          </div>
          <button
            type="button"
            onClick={() => setIsDeleteModalOpen(true)}
            disabled={!canDelete}
            className="inline-flex items-center gap-2 rounded-lg border border-red-800/80 bg-red-950/60 px-4 py-2 text-xs font-semibold text-red-300 shadow-sm hover:bg-red-900/80 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Delete Workspace...
          </button>
        </div>
      </section>

      {/* Confirmation Modal */}
      <DeleteWorkspaceModal
        isOpen={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
        organizationSlug={organizationSlug}
        organizationName={organizationName}
        onDeleted={onWorkspaceDeleted}
      />
    </div>
  );
}
