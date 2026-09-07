import { useState } from "react";
import { createCheckoutSession } from "../api";

export interface QuotaLimitModalProps {
  isOpen: boolean;
  onClose: () => void;
  type: "pages" | "audits";
  message?: string;
  canManageBilling?: boolean;
}

export function QuotaLimitModal({
  isOpen,
  onClose,
  type,
  message,
  canManageBilling = true,
}: QuotaLimitModalProps) {
  const [isRedirecting, setIsRedirecting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!isOpen) return null;

  async function handleUpgrade() {
    setIsRedirecting(true);
    setErrorMessage(null);
    try {
      const { checkoutUrl } = await createCheckoutSession("pro");
      window.location.href = checkoutUrl;
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to start upgrade.");
      setIsRedirecting(false);
    }
  }

  const defaultMessage =
    type === "pages"
      ? "You have reached the monitored page limit for your current subscription plan. Upgrade your plan to monitor additional landing pages."
      : "You have exhausted your monthly audit run quota for this billing period. Upgrade your plan to run additional audits.";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quota-modal-title"
      data-testid="quota-limit-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-200"
    >
      <div className="w-full max-w-md bg-slate-900 border border-indigo-500/30 rounded-xl shadow-2xl p-6 relative">
        <div className="w-12 h-12 rounded-full bg-indigo-500/10 border border-indigo-500/30 flex items-center justify-center mb-4 text-2xl">
          ⚡
        </div>

        <h2 id="quota-modal-title" className="text-xl font-bold text-slate-100 mb-2">
          {type === "pages" ? "Monitored Page Limit Reached" : "Monthly Audit Quota Exhausted"}
        </h2>

        <p className="text-sm text-slate-300 leading-relaxed mb-6">
          {message || defaultMessage}
        </p>

        {!canManageBilling && (
          <p className="text-xs text-slate-400 mb-4 italic">
            Only workspace owners and administrators can upgrade subscriptions. Please contact an administrator.
          </p>
        )}

        {errorMessage && (
          <div className="p-3 mb-4 rounded-lg bg-red-950/40 border border-red-900/50 text-xs text-red-300">
            {errorMessage}
          </div>
        )}

        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            data-testid="quota-modal-close-btn"
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm font-medium rounded-lg transition-colors"
          >
            Close
          </button>
          {canManageBilling && (
            <button
              type="button"
              onClick={handleUpgrade}
              disabled={isRedirecting}
              data-testid="quota-modal-upgrade-btn"
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium rounded-lg shadow-sm transition-colors disabled:opacity-50"
            >
              {isRedirecting ? "Redirecting..." : "Upgrade Plan"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
