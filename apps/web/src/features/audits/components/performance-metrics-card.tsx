import { useEffect, useState } from "react";
import type {
  AuditPerformanceResponse,
  PagePerformanceResult,
  PerformanceMetricRating,
  PerformanceStrategy,
  SinglePerformanceMetric,
} from "@pagepilot/contracts";
import { PERFORMANCE_PROVENANCE_LABEL } from "@pagepilot/contracts";
import { fetchAuditPerformance } from "../api.js";

export interface PerformanceMetricsCardProps {
  projectId?: string;
  pageId?: string;
  auditRunId?: string;
  performanceData?: AuditPerformanceResponse | null;
  isLoading?: boolean;
  error?: string | null;
}

const RATING_CLASSES: Record<PerformanceMetricRating, string> = {
  good: "border-emerald-500/30 bg-emerald-950/40 text-emerald-300",
  needs_improvement: "border-amber-500/30 bg-amber-950/40 text-amber-300",
  poor: "border-rose-500/30 bg-rose-950/40 text-rose-300",
  unavailable: "border-neutral-700 bg-neutral-800/40 text-neutral-400",
};

const RATING_LABELS: Record<PerformanceMetricRating, string> = {
  good: "Good",
  needs_improvement: "Needs Work",
  poor: "Poor",
  unavailable: "Unavailable",
};

function formatMetricValue(metric?: SinglePerformanceMetric | null): string {
  if (!metric || metric.value === null || metric.value === undefined) {
    return "N/A";
  }
  if (metric.unit === "ms") {
    if (metric.value >= 1000) {
      return `${(metric.value / 1000).toFixed(2)}s`;
    }
    return `${Math.round(metric.value)}ms`;
  }
  if (metric.unit === "unitless") {
    return metric.value.toFixed(3);
  }
  return `${metric.value}`;
}

function getScoreColor(score: number | null): { text: string; stroke: string; bg: string } {
  if (score === null) return { text: "text-neutral-400", stroke: "#525252", bg: "bg-neutral-800" };
  if (score >= 90) return { text: "text-emerald-400", stroke: "#10b981", bg: "bg-emerald-950/30" };
  if (score >= 50) return { text: "text-amber-400", stroke: "#f59e0b", bg: "bg-amber-950/30" };
  return { text: "text-rose-400", stroke: "#f43f5e", bg: "bg-rose-950/30" };
}

export function PerformanceMetricsCard({
  projectId,
  pageId,
  auditRunId,
  performanceData: initialData,
  isLoading: initialLoading,
  error: initialError,
}: PerformanceMetricsCardProps) {
  const [data, setData] = useState<AuditPerformanceResponse | null>(initialData ?? null);
  const [isLoading, setIsLoading] = useState<boolean>(initialLoading ?? false);
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [strategy, setStrategy] = useState<PerformanceStrategy>("mobile");

  useEffect(() => {
    if (initialData !== undefined) {
      setData(initialData);
    }
  }, [initialData]);

  useEffect(() => {
    if (initialLoading !== undefined) {
      setIsLoading(initialLoading);
    }
  }, [initialLoading]);

  useEffect(() => {
    if (initialError !== undefined) {
      setError(initialError);
    }
  }, [initialError]);

  useEffect(() => {
    if (initialData !== undefined || !projectId || !pageId || !auditRunId) {
      return;
    }

    let isMounted = true;
    setIsLoading(true);
    setError(null);

    fetchAuditPerformance(projectId, pageId, auditRunId)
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
            : "Failed to load performance metrics."
        );
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [projectId, pageId, auditRunId, initialData]);

  const currentResult: PagePerformanceResult | null | undefined =
    strategy === "mobile" ? data?.mobile : data?.desktop;

  const scoreColors = getScoreColor(currentResult?.performanceScore ?? null);
  const scorePercent = currentResult?.performanceScore ?? 0;
  const strokeDashoffset = 283 - (283 * scorePercent) / 100;

  return (
    <div
      data-testid="performance-metrics-card"
      className="my-8 overflow-hidden rounded-xl border border-neutral-800 bg-neutral-900/60 p-5 shadow-xl transition-all"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <h3 className="text-sm font-semibold tracking-wide text-neutral-100">
            Performance Intelligence (Lighthouse / PSI)
          </h3>
          <span
            data-testid="performance-provenance-badge"
            className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-950/50 px-2.5 py-0.5 text-[10px] font-medium tracking-wide text-emerald-300"
            title="Independent measured performance metrics from Google PageSpeed Insights"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
            {PERFORMANCE_PROVENANCE_LABEL}
          </span>
        </div>

        {/* Mobile / Desktop Switcher (Mobile default) */}
        <div
          data-testid="performance-strategy-switcher"
          className="inline-flex rounded-lg border border-neutral-800 bg-neutral-950 p-0.5 text-xs"
        >
          <button
            type="button"
            data-testid="strategy-mobile-btn"
            onClick={() => setStrategy("mobile")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-colors ${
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
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z"
              />
            </svg>
            Mobile
          </button>
          <button
            type="button"
            data-testid="strategy-desktop-btn"
            onClick={() => setStrategy("desktop")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-colors ${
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
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"
              />
            </svg>
            Desktop
          </button>
        </div>
      </div>

      <p className="mt-1 text-xs text-neutral-400">
        Lab performance simulation and real-user Core Web Vitals measured via Google PageSpeed Insights.
        Performance measurements do not alter deterministic PagePilot UX scores.
      </p>

      {/* Main Content */}
      <div className="mt-5">
        {isLoading ? (
          <div
            data-testid="performance-loading"
            className="flex min-h-[220px] flex-col items-center justify-center rounded-lg border border-neutral-800 bg-neutral-950/50 p-8 text-center"
          >
            <span className="h-7 w-7 animate-spin rounded-full border-2 border-emerald-400 border-t-transparent" />
            <p className="mt-3 text-xs text-neutral-400">
              Loading saved performance measurements…
            </p>
          </div>
        ) : error ? (
          <div
            data-testid="performance-error"
            className="flex min-h-[140px] flex-col items-center justify-center rounded-lg border border-red-900/40 bg-red-950/20 p-6 text-center"
          >
            <p className="text-xs font-medium text-red-300">
              Unable to load performance metrics: {error}
            </p>
          </div>
        ) : !data || (!data.mobile && !data.desktop) ? (
          <div
            data-testid="performance-empty"
            className="flex min-h-[140px] flex-col items-center justify-center rounded-lg border border-dashed border-neutral-800 bg-neutral-950/30 p-6 text-center"
          >
            <p className="text-xs text-neutral-400">
              No performance metrics recorded for this audit.
            </p>
            <p className="mt-1 text-[11px] text-neutral-500">
              The UX score does not include measured page speed.
            </p>
          </div>
        ) : currentResult?.status === "failed" ? (
          <div
            data-testid="performance-failed"
            className="flex min-h-[140px] flex-col items-center justify-center rounded-lg border border-amber-900/40 bg-amber-950/20 p-6 text-center"
          >
            <p className="text-xs font-medium text-amber-300">
              Performance measurement failed for {strategy} viewport.
            </p>
            {currentResult.errorMessage && (
              <p className="mt-1 text-[11px] text-neutral-400">
                {currentResult.errorMessage}
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {/* Top Row: Lighthouse Score Gauge & High-level Overview */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-4">
              {/* Score Gauge Card */}
              <div className="flex flex-col items-center justify-center rounded-lg border border-neutral-800 bg-neutral-950/70 p-5 text-center lg:col-span-1">
                <div className="relative flex h-28 w-28 items-center justify-center">
                  <svg className="h-full w-full -rotate-90 transform" viewBox="0 0 100 100">
                    <circle
                      cx="50"
                      cy="50"
                      r="45"
                      stroke="#262626"
                      strokeWidth="8"
                      fill="transparent"
                    />
                    {currentResult?.performanceScore !== null &&
                      currentResult?.performanceScore !== undefined && (
                        <circle
                          cx="50"
                          cy="50"
                          r="45"
                          stroke={scoreColors.stroke}
                          strokeWidth="8"
                          fill="transparent"
                          strokeDasharray="283"
                          strokeDashoffset={strokeDashoffset}
                          strokeLinecap="round"
                          className="transition-all duration-700 ease-out"
                        />
                      )}
                  </svg>
                  <div className="absolute flex flex-col items-center justify-center">
                    <span
                      data-testid="lighthouse-score-value"
                      className={`text-3xl font-bold tracking-tight ${scoreColors.text}`}
                    >
                      {currentResult?.performanceScore ?? "N/A"}
                    </span>
                    <span className="text-[10px] text-neutral-500">/ 100</span>
                  </div>
                </div>
                <div className="mt-3">
                  <div className="text-xs font-medium text-neutral-200">
                    Lighthouse Score
                  </div>
                  <div className="text-[10px] text-neutral-500">
                    Synthetic Lab Metric
                  </div>
                </div>
              </div>

              {/* Core Web Vitals Summary Card */}
              <div className="rounded-lg border border-neutral-800 bg-neutral-950/70 p-5 lg:col-span-3">
                <div className="flex items-center justify-between pb-3 border-b border-neutral-800/60">
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-200">
                      Core Web Vitals
                    </h4>
                    <span className="text-[11px] text-neutral-400">
                      Primary user-centric metrics defined by Google
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded bg-neutral-800 px-2 py-0.5 text-[10px] font-mono text-neutral-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      Field: Real Users (CruX)
                    </span>
                    <span className="inline-flex items-center gap-1 rounded bg-neutral-800 px-2 py-0.5 text-[10px] font-mono text-neutral-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-blue-400" />
                      Lab: Synthetic
                    </span>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
                  {/* LCP */}
                  <div className="rounded-md border border-neutral-800/80 bg-neutral-900/50 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-neutral-300">
                        Largest Contentful Paint (LCP)
                      </span>
                      {currentResult?.fieldMetrics?.lcp?.rating ? (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium border ${
                            RATING_CLASSES[currentResult.fieldMetrics.lcp.rating]
                          }`}
                        >
                          {RATING_LABELS[currentResult.fieldMetrics.lcp.rating]}
                        </span>
                      ) : currentResult?.labMetrics?.lcp?.rating ? (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium border ${
                            RATING_CLASSES[currentResult.labMetrics.lcp.rating]
                          }`}
                        >
                          {RATING_LABELS[currentResult.labMetrics.lcp.rating]}
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-2 flex items-baseline gap-2">
                      <div className="text-lg font-bold text-neutral-100">
                        {currentResult?.fieldMetrics?.lcp
                          ? formatMetricValue(currentResult.fieldMetrics.lcp)
                          : formatMetricValue(currentResult?.labMetrics?.lcp)}
                      </div>
                      <span className="text-[10px] text-neutral-400">
                        {currentResult?.fieldMetrics?.lcp ? "Field" : "Lab"}
                      </span>
                    </div>

                    <div className="mt-2 text-[11px] text-neutral-400 flex justify-between border-t border-neutral-800/50 pt-1.5">
                      <span>Lab: {formatMetricValue(currentResult?.labMetrics?.lcp)}</span>
                      <span>
                        Field:{" "}
                        {currentResult?.fieldMetrics?.lcp
                          ? formatMetricValue(currentResult.fieldMetrics.lcp)
                          : "No real-user data"}
                      </span>
                    </div>
                  </div>

                  {/* CLS */}
                  <div className="rounded-md border border-neutral-800/80 bg-neutral-900/50 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-neutral-300">
                        Cumulative Layout Shift (CLS)
                      </span>
                      {currentResult?.fieldMetrics?.cls?.rating ? (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium border ${
                            RATING_CLASSES[currentResult.fieldMetrics.cls.rating]
                          }`}
                        >
                          {RATING_LABELS[currentResult.fieldMetrics.cls.rating]}
                        </span>
                      ) : currentResult?.labMetrics?.cls?.rating ? (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium border ${
                            RATING_CLASSES[currentResult.labMetrics.cls.rating]
                          }`}
                        >
                          {RATING_LABELS[currentResult.labMetrics.cls.rating]}
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-2 flex items-baseline gap-2">
                      <div className="text-lg font-bold text-neutral-100">
                        {currentResult?.fieldMetrics?.cls
                          ? formatMetricValue(currentResult.fieldMetrics.cls)
                          : formatMetricValue(currentResult?.labMetrics?.cls)}
                      </div>
                      <span className="text-[10px] text-neutral-400">
                        {currentResult?.fieldMetrics?.cls ? "Field" : "Lab"}
                      </span>
                    </div>

                    <div className="mt-2 text-[11px] text-neutral-400 flex justify-between border-t border-neutral-800/50 pt-1.5">
                      <span>Lab: {formatMetricValue(currentResult?.labMetrics?.cls)}</span>
                      <span>
                        Field:{" "}
                        {currentResult?.fieldMetrics?.cls
                          ? formatMetricValue(currentResult.fieldMetrics.cls)
                          : "No real-user data"}
                      </span>
                    </div>
                  </div>

                  {/* INP (Field Only / Lab Surrogate TBT) */}
                  <div className="rounded-md border border-neutral-800/80 bg-neutral-900/50 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-neutral-300">
                        Interaction to Next Paint (INP)
                      </span>
                      {currentResult?.fieldMetrics?.inp?.rating ? (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium border ${
                            RATING_CLASSES[currentResult.fieldMetrics.inp.rating]
                          }`}
                        >
                          {RATING_LABELS[currentResult.fieldMetrics.inp.rating]}
                        </span>
                      ) : (
                        <span className="rounded border border-neutral-700 bg-neutral-800 px-1.5 py-0.5 text-[10px] text-neutral-400">
                          Field Only
                        </span>
                      )}
                    </div>

                    <div className="mt-2 flex items-baseline gap-2">
                      <div className="text-lg font-bold text-neutral-100">
                        {currentResult?.fieldMetrics?.inp?.value !== null &&
                        currentResult?.fieldMetrics?.inp?.value !== undefined
                          ? formatMetricValue(currentResult.fieldMetrics.inp)
                          : "Unavailable"}
                      </div>
                      <span className="text-[10px] text-neutral-400">
                        {currentResult?.fieldMetrics?.inp?.value !== null &&
                        currentResult?.fieldMetrics?.inp?.value !== undefined
                          ? "Field (CruX)"
                          : "Lab Surrogate: TBT"}
                      </span>
                    </div>

                    <div
                      data-testid="inp-surrogate-explanation"
                      className="mt-2 text-[10px] text-neutral-400 border-t border-neutral-800/50 pt-1.5 leading-relaxed"
                    >
                      {currentResult?.fieldMetrics?.inp?.value !== null &&
                      currentResult?.fieldMetrics?.inp?.value !== undefined ? (
                        <span>Real-user INP measured from Chrome UX Report.</span>
                      ) : (
                        <span>
                          INP requires real user interaction and is unavailable in synthetic lab audits.
                          Total Blocking Time (TBT: {formatMetricValue(currentResult?.labMetrics?.tbt)}) is measured as the lab responsiveness surrogate.
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Diagnostic Lab Metrics */}
            <div className="rounded-lg border border-neutral-800 bg-neutral-950/70 p-5">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-200">
                Diagnostic Lab Metrics
              </h4>
              <p className="mt-0.5 text-[11px] text-neutral-400">
                Detailed synthetic loading and responsiveness timings measured under simulated network and device conditions.
              </p>

              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {/* FCP */}
                <div className="rounded-md border border-neutral-800 bg-neutral-900/40 p-3">
                  <div className="text-[11px] text-neutral-400">First Contentful Paint</div>
                  <div className="mt-1 text-base font-semibold text-neutral-100">
                    {formatMetricValue(currentResult?.labMetrics?.fcp)}
                  </div>
                  {currentResult?.labMetrics?.fcp?.rating && (
                    <span
                      className={`mt-1 inline-block rounded px-1.5 py-0.2 text-[9px] font-medium border ${
                        RATING_CLASSES[currentResult.labMetrics.fcp.rating]
                      }`}
                    >
                      {RATING_LABELS[currentResult.labMetrics.fcp.rating]}
                    </span>
                  )}
                </div>

                {/* TBT */}
                <div className="rounded-md border border-neutral-800 bg-neutral-900/40 p-3">
                  <div className="text-[11px] text-neutral-400">Total Blocking Time</div>
                  <div className="mt-1 text-base font-semibold text-neutral-100">
                    {formatMetricValue(currentResult?.labMetrics?.tbt)}
                  </div>
                  {currentResult?.labMetrics?.tbt?.rating && (
                    <span
                      className={`mt-1 inline-block rounded px-1.5 py-0.2 text-[9px] font-medium border ${
                        RATING_CLASSES[currentResult.labMetrics.tbt.rating]
                      }`}
                    >
                      {RATING_LABELS[currentResult.labMetrics.tbt.rating]}
                    </span>
                  )}
                </div>

                {/* Speed Index */}
                <div className="rounded-md border border-neutral-800 bg-neutral-900/40 p-3">
                  <div className="text-[11px] text-neutral-400">Speed Index</div>
                  <div className="mt-1 text-base font-semibold text-neutral-100">
                    {formatMetricValue(currentResult?.labMetrics?.speedIndex)}
                  </div>
                  {currentResult?.labMetrics?.speedIndex?.rating && (
                    <span
                      className={`mt-1 inline-block rounded px-1.5 py-0.2 text-[9px] font-medium border ${
                        RATING_CLASSES[currentResult.labMetrics.speedIndex.rating]
                      }`}
                    >
                      {RATING_LABELS[currentResult.labMetrics.speedIndex.rating]}
                    </span>
                  )}
                </div>

                {/* TTFB */}
                <div className="rounded-md border border-neutral-800 bg-neutral-900/40 p-3">
                  <div className="text-[11px] text-neutral-400">Time to First Byte</div>
                  <div className="mt-1 text-base font-semibold text-neutral-100">
                    {formatMetricValue(currentResult?.labMetrics?.ttfb)}
                  </div>
                  {currentResult?.labMetrics?.ttfb?.rating && (
                    <span
                      className={`mt-1 inline-block rounded px-1.5 py-0.2 text-[9px] font-medium border ${
                        RATING_CLASSES[currentResult.labMetrics.ttfb.rating]
                      }`}
                    >
                      {RATING_LABELS[currentResult.labMetrics.ttfb.rating]}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Performance Opportunities */}
            <div className="rounded-lg border border-neutral-800 bg-neutral-950/70 p-5">
              <div className="flex items-center justify-between pb-3 border-b border-neutral-800/60">
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-200">
                    Top Performance Opportunities
                  </h4>
                  <p className="mt-0.5 text-[11px] text-neutral-400">
                    Actionable optimizations identified by Lighthouse to reduce load time.
                  </p>
                </div>
                <span className="text-[11px] font-mono text-neutral-400">
                  {currentResult?.opportunities?.length ?? 0} recommendations
                </span>
              </div>

              <div className="mt-4 space-y-3">
                {(!currentResult?.opportunities || currentResult.opportunities.length === 0) ? (
                  <div className="rounded-md border border-dashed border-neutral-800 bg-neutral-900/20 p-4 text-center text-xs text-neutral-400">
                    No major performance opportunities identified for this page.
                  </div>
                ) : (
                  currentResult.opportunities.map((opp, idx) => (
                    <div
                      key={opp.id || idx}
                      data-testid={`opportunity-item-${idx}`}
                      className="rounded-md border border-neutral-800 bg-neutral-900/40 p-3.5 transition hover:border-neutral-700"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                        <span className="text-xs font-semibold text-neutral-200">
                          {opp.title}
                        </span>
                        <div className="flex items-center gap-2">
                          {typeof opp.estimatedSavingsMs === "number" && opp.estimatedSavingsMs > 0 && (
                            <span className="rounded bg-amber-950/60 border border-amber-800/50 px-2 py-0.5 text-[10px] font-mono text-amber-300">
                              Save ~{Math.round(opp.estimatedSavingsMs)} ms
                            </span>
                          )}
                          {typeof opp.estimatedSavingsBytes === "number" && opp.estimatedSavingsBytes > 0 && (
                            <span className="rounded bg-blue-950/60 border border-blue-800/50 px-2 py-0.5 text-[10px] font-mono text-blue-300">
                              Save ~{Math.round(opp.estimatedSavingsBytes / 1024)} KiB
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="mt-1 text-[11px] text-neutral-400 leading-relaxed">
                        {opp.description}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
