import { useState, useEffect } from "react";
import type {
  AccessibilityImpact,
  AccessibilityStrategy,
  AuditAccessibilityResponse,
  PageAccessibilityResult,
  AccessibilityViolation,
} from "@pagepilot/contracts";
import { ACCESSIBILITY_PROVENANCE_LABEL } from "@pagepilot/contracts";
import { fetchAuditAccessibility } from "../api.js";

export interface AccessibilityEvidenceCardProps {
  projectId: string;
  pageId: string;
  auditRunId: string;
  initialData?: AuditAccessibilityResponse;
}

function getImpactBadgeClass(impact: AccessibilityImpact): string {
  switch (impact) {
    case "critical":
      return "border-rose-500/40 bg-rose-950/60 text-rose-300";
    case "serious":
      return "border-amber-500/40 bg-amber-950/60 text-amber-300";
    case "moderate":
      return "border-yellow-500/40 bg-yellow-950/60 text-yellow-300";
    case "minor":
      return "border-sky-500/40 bg-sky-950/60 text-sky-300";
    case "unknown":
    default:
      return "border-neutral-700 bg-neutral-800 text-neutral-300";
  }
}

export function AccessibilityEvidenceCard({
  projectId,
  pageId,
  auditRunId,
  initialData,
}: AccessibilityEvidenceCardProps) {
  const [data, setData] = useState<AuditAccessibilityResponse | null>(
    initialData ?? null
  );
  const [strategy, setStrategy] = useState<AccessibilityStrategy>("mobile");
  const [isLoading, setIsLoading] = useState<boolean>(!initialData);
  const [error, setError] = useState<string | null>(null);
  const [expandedRule, setExpandedRule] = useState<string | null>(null);

  useEffect(() => {
    if (initialData) {
      setData(initialData);
      setIsLoading(false);
      return;
    }

    let isMounted = true;
    setIsLoading(true);
    setError(null);

    fetchAuditAccessibility(projectId, pageId, auditRunId)
      .then((res) => {
        if (!isMounted) return;
        setData(res);
      })
      .catch((err) => {
        if (!isMounted) return;
        // A manual report can exist without this optional measurement.
        if (err?.status === 404 && err?.code === "NOT_FOUND") {
          setData(null);
          return;
        }
        setError(
          err instanceof Error
            ? err.message
            : "Failed to load accessibility evaluation."
        );
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [projectId, pageId, auditRunId, initialData]);

  const currentResult: PageAccessibilityResult | null | undefined =
    strategy === "mobile" ? data?.mobile : data?.desktop;

  return (
    <div
      data-testid="accessibility-evidence-card"
      className="my-8 overflow-hidden rounded-xl border border-neutral-800 bg-neutral-900/60 p-5 shadow-xl transition-all"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <svg
              className="h-4 w-4 text-purple-400"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
              />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
              />
            </svg>
            <h3 className="text-sm font-semibold tracking-wide text-neutral-100">
              Automated Accessibility Evaluation (axe-core)
            </h3>
          </div>
          <span
            data-testid="accessibility-provenance-badge"
            className="inline-flex items-center gap-1.5 rounded-full border border-purple-500/30 bg-purple-950/50 px-2.5 py-0.5 text-[10px] font-medium tracking-wide text-purple-300"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-purple-400"></span>
            {ACCESSIBILITY_PROVENANCE_LABEL}
          </span>
          <span className="rounded border border-neutral-800 bg-neutral-950 px-2 py-0.5 text-[10px] font-mono text-neutral-400">
            WCAG 2.1 AA
          </span>
        </div>

        {/* Strategy Switcher */}
        <div className="flex items-center rounded-lg border border-neutral-800 bg-neutral-950 p-0.5">
          <button
            type="button"
            data-testid="accessibility-strategy-mobile"
            onClick={() => setStrategy("mobile")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-all ${
              strategy === "mobile"
                ? "bg-neutral-800 text-neutral-100 shadow-sm"
                : "text-neutral-400 hover:text-neutral-200"
            }`}
          >
            <svg
              className="h-3.5 w-3.5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <rect x="7" y="2" width="10" height="20" rx="2" ry="2" />
              <line x1="11" y1="18" x2="13" y2="18" />
            </svg>
            Mobile
          </button>
          <button
            type="button"
            data-testid="accessibility-strategy-desktop"
            onClick={() => setStrategy("desktop")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-all ${
              strategy === "desktop"
                ? "bg-neutral-800 text-neutral-100 shadow-sm"
                : "text-neutral-400 hover:text-neutral-200"
            }`}
          >
            <svg
              className="h-3.5 w-3.5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
              <line x1="8" y1="21" x2="16" y2="21" />
              <line x1="12" y1="17" x2="12" y2="21" />
            </svg>
            Desktop
          </button>
        </div>
      </div>

      {/* Loading State */}
      {isLoading && (
        <div
          data-testid="accessibility-loading"
          className="my-8 flex flex-col items-center justify-center gap-3 py-12 text-center"
        >
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-purple-500 border-t-transparent" />
          <p className="text-xs text-neutral-400">
            Evaluating WCAG 2.1 AA accessibility compliance...
          </p>
        </div>
      )}

      {/* Error State */}
      {!isLoading && error && (
        <div
          data-testid="accessibility-error"
          role="alert"
          className="my-6 rounded-lg border border-red-900/50 bg-red-950/30 p-4 text-xs text-red-300"
        >
          <p className="font-semibold">Unable to load accessibility evaluation</p>
          <p className="mt-1 text-red-400/90">{error}</p>
        </div>
      )}

      {/* Content */}
      {!isLoading && !error && currentResult && (
        <div className="mt-5 space-y-5">
          {/* Summary Metric Cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-neutral-800 bg-neutral-950/60 p-3">
              <span className="text-[11px] font-medium text-neutral-400">
                Violations
              </span>
              <p className="mt-1 text-xl font-bold tracking-tight text-neutral-100">
                {currentResult.violationsCount}
              </p>
            </div>
            <div className="rounded-lg border border-neutral-800 bg-neutral-950/60 p-3">
              <span className="text-[11px] font-medium text-neutral-400">
                Passing Rules
              </span>
              <p className="mt-1 text-xl font-bold tracking-tight text-emerald-400">
                {currentResult.passesCount}
              </p>
            </div>
            <div className="rounded-lg border border-neutral-800 bg-neutral-950/60 p-3">
              <span className="text-[11px] font-medium text-neutral-400">
                Incomplete / Review
              </span>
              <p className="mt-1 text-xl font-bold tracking-tight text-neutral-300">
                {currentResult.incompleteCount}
              </p>
            </div>
            <div className="rounded-lg border border-neutral-800 bg-neutral-950/60 p-3">
              <span className="text-[11px] font-medium text-neutral-400">
                Critical & Serious
              </span>
              <p className="mt-1 text-xl font-bold tracking-tight text-rose-400">
                {currentResult.impactSummary.critical +
                  currentResult.impactSummary.serious}
              </p>
            </div>
          </div>

          {/* Impact Breakdown Bar */}
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-neutral-800/80 bg-neutral-950/40 p-2.5">
            <span className="text-[11px] font-medium text-neutral-400 mr-1">
              Impact Breakdown:
            </span>
            <span className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-950/40 px-2 py-0.5 text-[11px] text-rose-300 font-medium">
              Critical: {currentResult.impactSummary.critical}
            </span>
            <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-950/40 px-2 py-0.5 text-[11px] text-amber-300 font-medium">
              Serious: {currentResult.impactSummary.serious}
            </span>
            <span className="inline-flex items-center gap-1 rounded-md border border-yellow-500/30 bg-yellow-950/40 px-2 py-0.5 text-[11px] text-yellow-300 font-medium">
              Moderate: {currentResult.impactSummary.moderate}
            </span>
            <span className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-950/40 px-2 py-0.5 text-[11px] text-sky-300 font-medium">
              Minor: {currentResult.impactSummary.minor}
            </span>
            {currentResult.impactSummary.unknown > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-neutral-700 bg-neutral-800 px-2 py-0.5 text-[11px] text-neutral-300 font-medium">
                Unknown: {currentResult.impactSummary.unknown}
              </span>
            )}
          </div>

          {/* Clean State (0 violations) */}
          {currentResult.violationsCount === 0 && (
            <div
              data-testid="accessibility-clean-state"
              className="rounded-lg border border-emerald-900/40 bg-emerald-950/20 p-6 text-center"
            >
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-emerald-950 border border-emerald-800/60 text-emerald-400">
                <svg
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M5 13l4 4L19 7"
                  />
                </svg>
              </div>
              <h4 className="mt-3 text-sm font-semibold text-emerald-300">
                No Accessibility Violations Detected
              </h4>
              <p className="mt-1 text-xs text-neutral-400">
                All automated WCAG 2.1 AA rule evaluations passed for the {strategy}{" "}
                viewport.
              </p>
            </div>
          )}

          {/* Violations List */}
          {currentResult.violationsCount > 0 && (
            <div className="space-y-3">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
                Rule Violations ({currentResult.violations.length})
              </h4>
              <div className="space-y-2.5">
                {currentResult.violations.map((violation: AccessibilityViolation) => {
                  const isExpanded = expandedRule === violation.ruleId;
                  return (
                    <div
                      key={violation.ruleId}
                      data-testid="accessibility-violation-item"
                      className="overflow-hidden rounded-lg border border-neutral-800 bg-neutral-950/50 transition hover:border-neutral-700"
                    >
                      <div
                        data-testid="accessibility-violation-header"
                        className="flex cursor-pointer items-start justify-between gap-3 p-3.5"
                        onClick={() =>
                          setExpandedRule(isExpanded ? null : violation.ruleId)
                        }
                      >
                        <div className="flex flex-1 flex-col gap-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${getImpactBadgeClass(
                                violation.impact
                              )}`}
                            >
                              {violation.impact}
                            </span>
                            <span className="font-mono text-xs font-semibold text-neutral-200">
                              {violation.ruleId}
                            </span>
                            <span className="text-[11px] text-neutral-400">
                              • {violation.nodesCount} element
                              {violation.nodesCount > 1 ? "s" : ""} affected
                            </span>
                          </div>
                          <p className="text-xs text-neutral-300 font-medium">
                            {violation.help || violation.description}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <a
                            href={violation.helpUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 rounded border border-neutral-800 bg-neutral-900 px-2 py-1 text-[10px] font-medium text-purple-300 transition hover:bg-neutral-800 hover:text-purple-200"
                          >
                            <span>Learn more</span>
                            <svg
                              className="h-3 w-3"
                              fill="none"
                              viewBox="0 0 24 24"
                              stroke="currentColor"
                              strokeWidth={2}
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"
                              />
                            </svg>
                          </a>
                          <button
                            type="button"
                            className="text-neutral-400 hover:text-neutral-200 p-1"
                            aria-label={isExpanded ? "Collapse details" : "Expand details"}
                          >
                            <svg
                              className={`h-4 w-4 transform transition-transform ${
                                isExpanded ? "rotate-180" : ""
                              }`}
                              fill="none"
                              viewBox="0 0 24 24"
                              stroke="currentColor"
                              strokeWidth={2}
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="M19 9l-7 7-7-7"
                              />
                            </svg>
                          </button>
                        </div>
                      </div>

                      {/* Expanded Element Evidence & Bounded Snippets */}
                      {isExpanded && (
                        <div className="border-t border-neutral-800/80 bg-neutral-950/80 p-3.5 space-y-3">
                          <p className="text-xs text-neutral-400">
                            {violation.description}
                          </p>
                          {violation.nodes && violation.nodes.length > 0 && (
                            <div className="space-y-2">
                              <span className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                                Diagnostic Element Evidence:
                              </span>
                              {violation.nodes.map((node, nodeIdx) => (
                                <div
                                  key={nodeIdx}
                                  className="rounded border border-neutral-800/90 bg-neutral-900/80 p-2.5 space-y-1.5"
                                >
                                  {node.target && node.target.length > 0 && (
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[10px] font-medium text-neutral-400">
                                        Selector:
                                      </span>
                                      <code
                                        data-testid="accessibility-node-target"
                                        className="rounded bg-neutral-950 px-1.5 py-0.5 text-[11px] font-mono text-purple-300"
                                      >
                                        {node.target.join(" ")}
                                      </code>
                                    </div>
                                  )}
                                  {node.html && (
                                    <div>
                                      <span className="text-[10px] font-medium text-neutral-400">
                                        HTML Snippet:
                                      </span>
                                      <pre
                                        data-testid="accessibility-node-html"
                                        className="mt-0.5 max-h-24 overflow-x-auto rounded bg-neutral-950 p-2 text-[11px] font-mono text-neutral-300 whitespace-pre-wrap"
                                      >
                                        {node.html}
                                      </pre>
                                    </div>
                                  )}
                                  {node.failureSummary && (
                                    <p
                                      data-testid="accessibility-failure-summary"
                                      className="text-[11px] text-amber-300/90 font-medium"
                                    >
                                      {node.failureSummary}
                                    </p>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Missing / Unavailable Result for Strategy */}
      {!isLoading && !error && !currentResult && (
        <div
          data-testid="accessibility-empty-state"
          className="my-6 rounded-lg border border-neutral-800 bg-neutral-950/40 p-6 text-center text-xs text-neutral-400"
        >
          No accessibility evaluation recorded for the {strategy} viewport.
        </div>
      )}
    </div>
  );
}
