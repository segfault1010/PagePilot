import { z } from "zod";
import { isoDateTimeSchema } from "./audit-types.js";

/**
 * Performance Schema Version & Provenance Constants
 */
export const PERFORMANCE_SCHEMA_VERSION = "1.0.0" as const;
export const PERFORMANCE_PROVENANCE_LABEL = "MEASURED PERFORMANCE EVIDENCE" as const;
export const PERFORMANCE_PROVIDER_NAME = "google_pagespeed_insights" as const;

/**
 * Strategies for performance audits
 */
export const PERFORMANCE_STRATEGIES = ["mobile", "desktop"] as const;
export const performanceStrategySchema = z.enum(PERFORMANCE_STRATEGIES);
export type PerformanceStrategy = z.infer<typeof performanceStrategySchema>;

/**
 * Status of performance audit result
 */
export const PERFORMANCE_STATUSES = ["completed", "failed", "unavailable"] as const;
export const performanceStatusSchema = z.enum(PERFORMANCE_STATUSES);
export type PerformanceStatus = z.infer<typeof performanceStatusSchema>;

/**
 * Qualitative assessment rating for performance metrics
 */
export const PERFORMANCE_METRIC_RATINGS = [
  "good",
  "needs_improvement",
  "poor",
  "unavailable",
] as const;
export const performanceMetricRatingSchema = z.enum(PERFORMANCE_METRIC_RATINGS);
export type PerformanceMetricRating = z.infer<typeof performanceMetricRatingSchema>;

/**
 * Standard Web Vitals Thresholds
 */
export const LCP_GOOD_THRESHOLD_MS = 2500 as const;
export const LCP_POOR_THRESHOLD_MS = 4000 as const;

export const CLS_GOOD_THRESHOLD = 0.1 as const;
export const CLS_POOR_THRESHOLD = 0.25 as const;

export const INP_GOOD_THRESHOLD_MS = 200 as const;
export const INP_POOR_THRESHOLD_MS = 500 as const;

export const FCP_GOOD_THRESHOLD_MS = 1800 as const;
export const FCP_POOR_THRESHOLD_MS = 3000 as const;

export const TBT_GOOD_THRESHOLD_MS = 200 as const;
export const TBT_POOR_THRESHOLD_MS = 600 as const;

export const TTFB_GOOD_THRESHOLD_MS = 800 as const;
export const TTFB_POOR_THRESHOLD_MS = 1800 as const;

export const SPEED_INDEX_GOOD_THRESHOLD_MS = 3400 as const;
export const SPEED_INDEX_POOR_THRESHOLD_MS = 5800 as const;

export const PERFORMANCE_SCORE_GOOD_THRESHOLD = 90 as const;
export const PERFORMANCE_SCORE_POOR_THRESHOLD = 50 as const;

/**
 * Rates a metric value deterministically based on Google Web Vitals thresholds.
 */
export function ratePerformanceMetric(
  metric: "lcp" | "cls" | "inp" | "fcp" | "tbt" | "ttfb" | "speedIndex" | "performanceScore",
  value: number | null | undefined
): PerformanceMetricRating {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return "unavailable";
  }

  switch (metric) {
    case "lcp":
      if (value <= LCP_GOOD_THRESHOLD_MS) return "good";
      if (value <= LCP_POOR_THRESHOLD_MS) return "needs_improvement";
      return "poor";

    case "cls":
      if (value <= CLS_GOOD_THRESHOLD) return "good";
      if (value <= CLS_POOR_THRESHOLD) return "needs_improvement";
      return "poor";

    case "inp":
      if (value <= INP_GOOD_THRESHOLD_MS) return "good";
      if (value <= INP_POOR_THRESHOLD_MS) return "needs_improvement";
      return "poor";

    case "fcp":
      if (value <= FCP_GOOD_THRESHOLD_MS) return "good";
      if (value <= FCP_POOR_THRESHOLD_MS) return "needs_improvement";
      return "poor";

    case "tbt":
      if (value <= TBT_GOOD_THRESHOLD_MS) return "good";
      if (value <= TBT_POOR_THRESHOLD_MS) return "needs_improvement";
      return "poor";

    case "ttfb":
      if (value <= TTFB_GOOD_THRESHOLD_MS) return "good";
      if (value <= TTFB_POOR_THRESHOLD_MS) return "needs_improvement";
      return "poor";

    case "speedIndex":
      if (value <= SPEED_INDEX_GOOD_THRESHOLD_MS) return "good";
      if (value <= SPEED_INDEX_POOR_THRESHOLD_MS) return "needs_improvement";
      return "poor";

    case "performanceScore":
      if (value >= PERFORMANCE_SCORE_GOOD_THRESHOLD) return "good";
      if (value >= PERFORMANCE_SCORE_POOR_THRESHOLD) return "needs_improvement";
      return "poor";

    default:
      return "unavailable";
  }
}

/**
 * Normalized single metric schema
 */
export const singlePerformanceMetricSchema = z.object({
  name: z.string(),
  label: z.string(),
  value: z.number().nullable(),
  unit: z.enum(["ms", "score", "unitless"]),
  rating: performanceMetricRatingSchema,
  description: z.string().optional(),
});
export type SinglePerformanceMetric = z.infer<typeof singlePerformanceMetricSchema>;

/**
 * Lab performance metrics extracted from synthetic Lighthouse evaluation
 */
export const labPerformanceMetricsSchema = z.object({
  performanceScore: z.number().int().min(0).max(100).nullable(),
  lcp: singlePerformanceMetricSchema,
  cls: singlePerformanceMetricSchema,
  fcp: singlePerformanceMetricSchema,
  tbt: singlePerformanceMetricSchema,
  speedIndex: singlePerformanceMetricSchema,
  ttfb: singlePerformanceMetricSchema.optional(),
});
export type LabPerformanceMetrics = z.infer<typeof labPerformanceMetricsSchema>;

/**
 * Field performance metrics extracted from Chrome User Experience Report (CruX)
 * over the previous 28 days.
 */
export const fieldPerformanceMetricsSchema = z.object({
  hasFieldData: z.boolean(),
  collectionPeriod: z.string().nullable().optional(),
  inp: singlePerformanceMetricSchema.nullable(),
  lcp: singlePerformanceMetricSchema.nullable(),
  cls: singlePerformanceMetricSchema.nullable(),
  fcp: singlePerformanceMetricSchema.nullable(),
  ttfb: singlePerformanceMetricSchema.nullable().optional(),
});
export type FieldPerformanceMetrics = z.infer<typeof fieldPerformanceMetricsSchema>;

/**
 * Actionable performance opportunity audit item
 */
export const performanceOpportunitySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(200),
  description: z.string().max(1000),
  estimatedSavingsMs: z.number().nullable().optional(),
  estimatedSavingsBytes: z.number().nullable().optional(),
  score: z.number().min(0).max(1).nullable().optional(),
});
export type PerformanceOpportunity = z.infer<typeof performanceOpportunitySchema>;

/**
 * Page Performance Result representing a single strategy audit
 */
export const pagePerformanceResultSchema = z.object({
  id: z.string().uuid().optional(),
  organizationId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  monitoredPageId: z.string().uuid().optional(),
  auditRunId: z.string().uuid(),
  auditReportId: z.string().uuid().nullable().optional(),
  strategy: performanceStrategySchema,
  status: performanceStatusSchema,
  performanceScore: z.number().int().min(0).max(100).nullable(),
  labMetrics: labPerformanceMetricsSchema.nullable(),
  fieldMetrics: fieldPerformanceMetricsSchema.nullable(),
  opportunities: z.array(performanceOpportunitySchema).default([]),
  provenance: z.literal(PERFORMANCE_PROVENANCE_LABEL).default(PERFORMANCE_PROVENANCE_LABEL),
  provider: z.string().default(PERFORMANCE_PROVIDER_NAME),
  schemaVersion: z.literal(PERFORMANCE_SCHEMA_VERSION).default(PERFORMANCE_SCHEMA_VERSION),
  errorMessage: z.string().nullable().optional(),
  createdAt: isoDateTimeSchema.optional(),
  updatedAt: isoDateTimeSchema.optional(),
});
export type PagePerformanceResult = z.infer<typeof pagePerformanceResultSchema>;

/**
 * API Response envelope returning performance audits for both viewports
 */
export const auditPerformanceResponseSchema = z.object({
  auditRunId: z.string().uuid(),
  monitoredPageId: z.string().uuid(),
  targetUrl: z.string().url(),
  mobile: pagePerformanceResultSchema.nullable(),
  desktop: pagePerformanceResultSchema.nullable(),
  provenance: z.literal(PERFORMANCE_PROVENANCE_LABEL).default(PERFORMANCE_PROVENANCE_LABEL),
});
export type AuditPerformanceResponse = z.infer<typeof auditPerformanceResponseSchema>;
