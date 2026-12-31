import { useEffect, useState } from "react";
import type { BillingOverviewResponse, Role } from "@pagepilot/contracts";
import {
  createCheckoutSession,
  createCustomerPortalSession,
  getBillingOverview,
} from "../api";

export interface BillingSettingsCardProps {
  userRole?: Role;
}

export function BillingSettingsCard({ userRole = "owner" }: BillingSettingsCardProps) {
  const [overview, setOverview] = useState<BillingOverviewResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  const canManageBilling = userRole === "owner" || userRole === "admin";

  useEffect(() => {
    let isMounted = true;
    async function load() {
      setIsLoading(true);
      setErrorMessage(null);
      try {
        const data = await getBillingOverview();
        if (isMounted) setOverview(data);
      } catch (err: any) {
        if (isMounted) setErrorMessage(err.message || "Failed to load billing overview.");
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }
    load();
    return () => {
      isMounted = false;
    };
  }, []);

  async function handleUpgrade(planId: "pro" | "team") {
    setActionLoading(planId);
    setErrorMessage(null);
    try {
      const { checkoutUrl } = await createCheckoutSession(planId);
      window.location.href = checkoutUrl;
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to initiate checkout.");
      setActionLoading(null);
    }
  }

  async function handlePortal() {
    setActionLoading("portal");
    setErrorMessage(null);
    try {
      const { portalUrl } = await createCustomerPortalSession();
      window.location.href = portalUrl;
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to open customer portal.");
      setActionLoading(null);
    }
  }

  if (isLoading) {
    return (
      <div
        data-testid="billing-loading"
        className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 animate-pulse"
      >
        <div className="h-6 w-48 bg-slate-800 rounded mb-4" />
        <div className="h-4 w-64 bg-slate-800 rounded mb-8" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="h-24 bg-slate-800/50 rounded-lg" />
          <div className="h-24 bg-slate-800/50 rounded-lg" />
        </div>
      </div>
    );
  }

  if (errorMessage && !overview) {
    return (
      <div
        data-testid="billing-error"
        className="rounded-xl border border-red-900/50 bg-red-950/20 p-6 text-red-300"
      >
        <h3 className="font-semibold text-lg mb-2">Billing Information Unavailable</h3>
        <p className="text-sm text-red-400 mb-4">{errorMessage}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="px-4 py-2 bg-red-900/50 hover:bg-red-800/60 text-red-200 text-sm font-medium rounded-lg transition-colors"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!overview) return null;

  const { subscription, limits, usage, isPastDue, isGracePeriodActive, daysRemainingInGracePeriod } = overview;
  const isEnterprise = subscription.planId === "enterprise";
  const pagePct = isEnterprise ? 0 : Math.min(100, Math.round((usage.activePagesCount / limits.maxMonitoredPages) * 100));
  const auditPct = isEnterprise ? 0 : Math.min(100, Math.round((usage.monthlyAuditRunsCount / limits.monthlyAuditRunsQuota) * 100));

  const periodEndFormatted = new Date(usage.periodEnd).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  return (
    <div data-testid="billing-settings-card" className="rounded-xl border border-slate-800 bg-slate-900/80 shadow-xl overflow-hidden">
      {/* Header Banner */}
      <div className="p-6 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3 mb-1">
            <h2 className="text-xl font-bold text-slate-100">Subscription & Usage</h2>
            <span
              data-testid="plan-badge"
              className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold uppercase tracking-wider bg-indigo-500/20 text-indigo-300 border border-indigo-500/30"
            >
              {limits.name} Plan
            </span>
            <span
              data-testid="status-badge"
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium capitalize ${
                subscription.status === "active"
                  ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                  : subscription.status === "past_due"
                  ? "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                  : "bg-slate-700 text-slate-300"
              }`}
            >
              {subscription.status.replace("_", " ")}
            </span>
          </div>
          <p className="text-sm text-slate-400">
            Current billing period ends on <span className="text-slate-300 font-medium">{periodEndFormatted}</span>.
          </p>
        </div>

        {/* Top Actions */}
        {canManageBilling && (
          <div className="flex items-center gap-2">
            {subscription.stripeCustomerId ? (
              <button
                type="button"
                data-testid="manage-portal-btn"
                onClick={handlePortal}
                disabled={actionLoading === "portal"}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-medium rounded-lg border border-slate-700 transition-colors disabled:opacity-50"
              >
                {actionLoading === "portal" ? "Opening Portal..." : "Manage Subscription"}
              </button>
            ) : (
              <button
                type="button"
                data-testid="upgrade-pro-btn"
                onClick={() => handleUpgrade("pro")}
                disabled={actionLoading === "pro"}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium rounded-lg shadow-sm transition-colors disabled:opacity-50"
              >
                {actionLoading === "pro" ? "Redirecting..." : "Upgrade to Pro"}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Grace Period Warning Banner */}
      {isPastDue && isGracePeriodActive && (
        <div
          data-testid="grace-period-banner"
          className="bg-amber-950/40 border-b border-amber-900/60 p-4 text-sm text-amber-300 flex items-start gap-3"
        >
          <span className="text-lg">⚠️</span>
          <div>
            <p className="font-semibold text-amber-200">Subscription Payment Past Due</p>
            <p className="text-amber-300/90 mt-0.5">
              You have <span className="font-bold text-white">{daysRemainingInGracePeriod}</span> day(s) remaining in your grace period. Please update your payment method to prevent automated scans and page monitoring from pausing.
            </p>
          </div>
        </div>
      )}

      {/* Quota Usage Progress Grid */}
      <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Monitored Pages Quota Card */}
        <div data-testid="pages-quota-card" className="p-4 rounded-lg bg-slate-950/50 border border-slate-800/80">
          <div className="flex justify-between items-center mb-2">
            <span className="text-sm font-medium text-slate-300">Monitored Pages</span>
            <span className="text-xs font-semibold text-slate-400" data-testid="pages-count-text">
              {isEnterprise ? `${usage.activePagesCount} active (Custom)` : `${usage.activePagesCount} / ${limits.maxMonitoredPages} active`}
            </span>
          </div>
          <div className="w-full bg-slate-800 rounded-full h-2.5 overflow-hidden">
            <div
              className={`h-2.5 rounded-full transition-all duration-300 ${
                pagePct >= 100 ? "bg-red-500" : pagePct >= 80 ? "bg-amber-500" : "bg-indigo-500"
              }`}
              style={{ width: `${isEnterprise ? 100 : pagePct}%` }}
              role="progressbar"
              aria-valuenow={usage.activePagesCount}
              aria-valuemin={0}
              aria-valuemax={limits.maxMonitoredPages}
            />
          </div>
          <p className="text-xs text-slate-500 mt-2">
            {isEnterprise
              ? "Custom page capacity defined in your enterprise agreement."
              : limits.maxMonitoredPages - usage.activePagesCount > 0
              ? `${limits.maxMonitoredPages - usage.activePagesCount} page slots remaining on your plan.`
              : "Plan limit reached. Upgrade to monitor additional pages."}
          </p>
        </div>

        {/* Monthly Audit Runs Quota Card */}
        <div data-testid="audits-quota-card" className="p-4 rounded-lg bg-slate-950/50 border border-slate-800/80">
          <div className="flex justify-between items-center mb-2">
            <span className="text-sm font-medium text-slate-300">Monthly Audit Runs</span>
            <span className="text-xs font-semibold text-slate-400" data-testid="audits-count-text">
              {isEnterprise ? `${usage.monthlyAuditRunsCount} runs (Custom)` : `${usage.monthlyAuditRunsCount} / ${limits.monthlyAuditRunsQuota} runs`}
            </span>
          </div>
          <div className="w-full bg-slate-800 rounded-full h-2.5 overflow-hidden">
            <div
              className={`h-2.5 rounded-full transition-all duration-300 ${
                auditPct >= 100 ? "bg-red-500" : auditPct >= 80 ? "bg-amber-500" : "bg-indigo-500"
              }`}
              style={{ width: `${isEnterprise ? 100 : auditPct}%` }}
              role="progressbar"
              aria-valuenow={usage.monthlyAuditRunsCount}
              aria-valuemin={0}
              aria-valuemax={limits.monthlyAuditRunsQuota}
            />
          </div>
          <p className="text-xs text-slate-500 mt-2">
            {isEnterprise
              ? "Custom monthly audit quota defined in your enterprise agreement."
              : limits.monthlyAuditRunsQuota - usage.monthlyAuditRunsCount > 0
              ? `${limits.monthlyAuditRunsQuota - usage.monthlyAuditRunsCount} audits remaining this billing period.`
              : "Monthly quota exhausted. Upgrade for additional capacity."}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Audits in progress reserve a slot. Failed audits give it back automatically.
          </p>
        </div>
      </div>

      {/* Plan Comparison / Upgrade Grid (if not enterprise) */}
      {subscription.planId !== "enterprise" && canManageBilling && (
        <div className="p-6 border-t border-slate-800/60 bg-slate-950/30">
          <h3 className="text-sm font-semibold text-slate-200 uppercase tracking-wider mb-4">
            Available Plan Upgrades
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {subscription.planId === "free" && (
              <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/60 flex flex-col justify-between">
                <div>
                  <div className="flex justify-between items-baseline mb-1">
                    <h4 className="font-bold text-slate-100">Pro Plan</h4>
                    <span className="text-xs text-slate-400 font-semibold">$29 / mo</span>
                  </div>
                  <p className="text-xs text-slate-400 mb-3">
                    5 monitored pages, 100 monthly audits, 5 team members.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="upgrade-pro-card-btn"
                  onClick={() => handleUpgrade("pro")}
                  disabled={actionLoading === "pro"}
                  className="w-full py-2 bg-indigo-600/90 hover:bg-indigo-600 text-white text-xs font-semibold rounded-md transition-colors"
                >
                  {actionLoading === "pro" ? "Redirecting..." : "Select Pro Plan"}
                </button>
              </div>
            )}

            {subscription.planId !== "team" && (
              <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/60 flex flex-col justify-between">
                <div>
                  <div className="flex justify-between items-baseline mb-1">
                    <h4 className="font-bold text-slate-100">Team Plan</h4>
                    <span className="text-xs text-slate-400 font-semibold">$99 / mo</span>
                  </div>
                  <p className="text-xs text-slate-400 mb-3">
                    25 monitored pages, 500 monthly audits, unlimited team members, 1-year history.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="upgrade-team-card-btn"
                  onClick={() => handleUpgrade("team")}
                  disabled={actionLoading === "team"}
                  className="w-full py-2 bg-indigo-600/90 hover:bg-indigo-600 text-white text-xs font-semibold rounded-md transition-colors"
                >
                  {actionLoading === "team" ? "Redirecting..." : "Select Team Plan"}
                </button>
              </div>
            )}

            <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/60 flex flex-col justify-between">
              <div>
                <div className="flex justify-between items-baseline mb-1">
                  <h4 className="font-bold text-slate-100">Enterprise</h4>
                  <span className="text-xs text-indigo-400 font-semibold">Custom</span>
                </div>
                <p className="text-xs text-slate-400 mb-3">
                  Custom pages, custom monthly audits, dedicated support, custom data retention.
                </p>
              </div>
              <a
                href="mailto:sales@pagepilot.dev?subject=PagePilot%20Enterprise%20Inquiry"
                className="w-full py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-md transition-colors text-center block"
              >
                Contact Sales
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Non-admin notice */}
      {!canManageBilling && (
        <div className="p-4 border-t border-slate-800/60 bg-slate-950/20 text-xs text-slate-500 text-center">
          Only workspace owners and administrators can change subscription tiers and manage billing.
        </div>
      )}
    </div>
  );
}
