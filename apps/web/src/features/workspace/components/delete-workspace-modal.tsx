import { useState } from "react";
import { deleteWorkspace, PrivacyApiClientError } from "../privacy-api.js";

export interface DeleteWorkspaceModalProps {
  isOpen: boolean;
  onClose: () => void;
  organizationSlug: string;
  organizationName: string;
  onDeleted: () => void;
}

export function DeleteWorkspaceModal({
  isOpen,
  onClose,
  organizationSlug,
  organizationName,
  onDeleted,
}: DeleteWorkspaceModalProps) {
  const [confirmSlug, setConfirmSlug] = useState("");
  const [confirmationText, setConfirmationText] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!isOpen) return null;

  const isSlugValid = confirmSlug.trim() === organizationSlug;
  const isPhraseValid = confirmationText.trim() === "DELETE WORKSPACE";
  const canSubmit = isSlugValid && isPhraseValid && !isDeleting;

  async function handleDelete(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;

    setIsDeleting(true);
    setErrorMessage(null);

    try {
      await deleteWorkspace({
        confirmSlug: confirmSlug.trim(),
        confirmationText: "DELETE WORKSPACE",
      });

      onDeleted();
    } catch (err: any) {
      if (err instanceof PrivacyApiClientError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage(err?.message || "An unexpected error occurred while deleting the workspace.");
      }
      setIsDeleting(false);
    }
  }

  function handleCancel() {
    if (isDeleting) return;
    setConfirmSlug("");
    setConfirmationText("");
    setErrorMessage(null);
    onClose();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-workspace-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
    >
      <div className="relative w-full max-w-lg rounded-2xl border border-red-900/60 bg-neutral-950 p-6 shadow-2xl text-left">
        {/* Header */}
        <div className="flex items-start gap-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-950/80 border border-red-800/80 text-red-400">
            <svg
              className="h-5 w-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
          </div>
          <div className="flex-1">
            <h2 id="delete-workspace-title" className="text-base font-semibold text-red-200">
              Delete Workspace: {organizationName}
            </h2>
            <p className="mt-1 text-xs text-neutral-400 leading-relaxed">
              This action is permanent, irreversible, and supports GDPR Article 17 erasure requests.
              All monitored pages, audit history, score trends, visual reviews, accessibility
              evidence, and uploaded screenshot assets will be immediately and irrevocably purged.
              Any active commercial subscription will be canceled with Stripe.
            </p>
          </div>
        </div>

        {/* Error Alert */}
        {errorMessage && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-red-800/60 bg-red-950/40 p-3 text-xs text-red-300"
          >
            {errorMessage}
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleDelete} className="mt-6 space-y-4">
          {/* Step 1: Confirm Slug */}
          <div>
            <label
              htmlFor="confirm-slug-input"
              className="block text-xs font-medium text-neutral-300"
            >
              1. Type workspace slug <span className="font-mono text-red-400">{organizationSlug}</span> to confirm:
            </label>
            <input
              id="confirm-slug-input"
              type="text"
              value={confirmSlug}
              onChange={(e) => setConfirmSlug(e.target.value)}
              placeholder={organizationSlug}
              disabled={isDeleting}
              autoComplete="off"
              className="mt-1.5 block w-full rounded-lg border border-neutral-800 bg-neutral-900 px-3 py-2 text-xs text-neutral-200 placeholder-neutral-600 focus:border-red-500 focus:outline-none focus:ring-1 focus:ring-red-500 disabled:opacity-50"
            />
          </div>

          {/* Step 2: Confirm Phrase */}
          <div>
            <label
              htmlFor="confirm-phrase-input"
              className="block text-xs font-medium text-neutral-300"
            >
              2. Type <span className="font-mono text-red-400">DELETE WORKSPACE</span> to confirm:
            </label>
            <input
              id="confirm-phrase-input"
              type="text"
              value={confirmationText}
              onChange={(e) => setConfirmationText(e.target.value)}
              placeholder="DELETE WORKSPACE"
              disabled={isDeleting}
              autoComplete="off"
              className="mt-1.5 block w-full rounded-lg border border-neutral-800 bg-neutral-900 px-3 py-2 text-xs text-neutral-200 placeholder-neutral-600 focus:border-red-500 focus:outline-none focus:ring-1 focus:ring-red-500 disabled:opacity-50"
            />
          </div>

          {/* Actions */}
          <div className="mt-6 flex items-center justify-end gap-3 pt-4 border-t border-neutral-900">
            <button
              type="button"
              onClick={handleCancel}
              disabled={isDeleting}
              className="rounded-lg border border-neutral-800 px-3 py-2 text-xs font-medium text-neutral-400 hover:bg-neutral-900 hover:text-neutral-200 transition disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center justify-center rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-red-500 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {isDeleting ? (
                <>
                  <svg
                    className="mr-2 h-3.5 w-3.5 animate-spin text-white"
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
                  Purging Workspace...
                </>
              ) : (
                "Permanently Delete Workspace"
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
