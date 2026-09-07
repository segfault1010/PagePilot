import { z } from "zod";
import { isoDateTimeSchema } from "./audit-types.js";

/**
 * Accessibility Schema Version & Provenance Constants
 */
export const ACCESSIBILITY_SCHEMA_VERSION = "1.0.0" as const;
export const ACCESSIBILITY_PROVENANCE_LABEL = "AUTOMATED ACCESSIBILITY EVIDENCE" as const;
export const ACCESSIBILITY_PROVIDER_NAME = "axe-core" as const;

/**
 * Supported strategies / viewports for accessibility evaluations
 */
export const ACCESSIBILITY_STRATEGIES = ["mobile", "desktop"] as const;
export const accessibilityStrategySchema = z.enum(ACCESSIBILITY_STRATEGIES);
export type AccessibilityStrategy = z.infer<typeof accessibilityStrategySchema>;

/**
 * Evaluation run statuses
 */
export const ACCESSIBILITY_STATUSES = ["completed", "failed", "unavailable"] as const;
export const accessibilityStatusSchema = z.enum(ACCESSIBILITY_STATUSES);
export type AccessibilityStatus = z.infer<typeof accessibilityStatusSchema>;

/**
 * Closed set of impact ratings.
 * Strictly aligned end-to-end between contracts and PostgreSQL check constraint.
 */
export const ACCESSIBILITY_IMPACTS = [
  "critical",
  "serious",
  "moderate",
  "minor",
  "unknown",
] as const;
export const accessibilityImpactSchema = z.enum(ACCESSIBILITY_IMPACTS);
export type AccessibilityImpact = z.infer<typeof accessibilityImpactSchema>;

/**
 * Bounds for persisted node HTML and diagnostic summaries.
 * Avoids storing raw page HTML and prevents multi-megabyte JSONB bloat.
 */
export const MAX_NODE_HTML_LENGTH = 500 as const;
export const MAX_FAILURE_SUMMARY_LENGTH = 1000 as const;
export const MAX_NODES_PER_VIOLATION = 10 as const;

/**
 * Normalizes axe-core impact strings (which can be null, undefined, or arbitrary casing)
 * to our closed set of valid AccessibilityImpact values.
 */
export function normalizeAxeImpact(impact?: string | null): AccessibilityImpact {
  if (!impact) return "unknown";
  const normalized = impact.toLowerCase().trim();
  if (
    normalized === "critical" ||
    normalized === "serious" ||
    normalized === "moderate" ||
    normalized === "minor"
  ) {
    return normalized;
  }
  return "unknown";
}

/**
 * Sanitizes and truncates node HTML snippets.
 * Strips script tags and truncates to MAX_NODE_HTML_LENGTH.
 */
export function sanitizeAndTruncateNodeHtml(html?: string | null): string {
  if (!html) return "";
  // Strip any script tags and event handlers
  let sanitized = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .trim();

  if (sanitized.length > MAX_NODE_HTML_LENGTH) {
    sanitized = sanitized.slice(0, MAX_NODE_HTML_LENGTH) + "...";
  }
  return sanitized;
}

/**
 * Truncates failure summary text to MAX_FAILURE_SUMMARY_LENGTH.
 */
export function truncateFailureSummary(summary?: string | null): string | undefined {
  if (!summary) return undefined;
  const trimmed = summary.trim();
  if (trimmed.length > MAX_FAILURE_SUMMARY_LENGTH) {
    return trimmed.slice(0, MAX_FAILURE_SUMMARY_LENGTH) + "...";
  }
  return trimmed;
}

/**
 * Diagnostic node snippet representation.
 * Canonical source of truth for selector and element evidence.
 */
export const accessibilityNodeSchema = z.object({
  target: z.array(z.string()).default([]),
  html: z.string().max(MAX_NODE_HTML_LENGTH + 10),
  failureSummary: z.string().max(MAX_FAILURE_SUMMARY_LENGTH + 10).optional(),
});
export type AccessibilityNode = z.infer<typeof accessibilityNodeSchema>;

/**
 * Deterministically derives flat selector strings from canonical nodes.
 * Avoids storing duplicate representations in the database.
 */
export function extractSelectorsFromNodes(nodes?: AccessibilityNode[] | null): string[] {
  if (!nodes || nodes.length === 0) return [];
  const selectors: string[] = [];
  for (const node of nodes) {
    if (Array.isArray(node.target)) {
      for (const t of node.target) {
        if (typeof t === "string" && t.trim().length > 0 && !selectors.includes(t.trim())) {
          selectors.push(t.trim());
        }
      }
    }
  }
  return selectors;
}

/**
 * Individual accessibility rule violation
 */
export const accessibilityViolationSchema = z.object({
  id: z.string().uuid().optional(),
  ruleId: z.string().min(1),
  impact: accessibilityImpactSchema,
  description: z.string(),
  help: z.string(),
  helpUrl: z.string().url(),
  nodesCount: z.number().int().nonnegative().default(1),
  nodes: z.array(accessibilityNodeSchema).default([]),
  tags: z.array(z.string()).default([]),
});
export type AccessibilityViolation = z.infer<typeof accessibilityViolationSchema>;

/**
 * Aggregated breakdown of violations by impact
 */
export const accessibilityImpactSummarySchema = z.object({
  critical: z.number().int().nonnegative().default(0),
  serious: z.number().int().nonnegative().default(0),
  moderate: z.number().int().nonnegative().default(0),
  minor: z.number().int().nonnegative().default(0),
  unknown: z.number().int().nonnegative().default(0),
  total: z.number().int().nonnegative().default(0),
});
export type AccessibilityImpactSummary = z.infer<typeof accessibilityImpactSummarySchema>;

/**
 * Evaluation result for a single strategy (viewport)
 */
export const pageAccessibilityResultSchema = z.object({
  id: z.string().uuid().optional(),
  organizationId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  monitoredPageId: z.string().uuid().optional(),
  auditRunId: z.string().uuid(),
  auditReportId: z.string().uuid().nullable().optional(),
  strategy: accessibilityStrategySchema,
  status: accessibilityStatusSchema,
  violationsCount: z.number().int().nonnegative().default(0),
  passesCount: z.number().int().nonnegative().default(0),
  incompleteCount: z.number().int().nonnegative().default(0),
  impactSummary: accessibilityImpactSummarySchema,
  violations: z.array(accessibilityViolationSchema).default([]),
  provenance: z.literal(ACCESSIBILITY_PROVENANCE_LABEL).default(ACCESSIBILITY_PROVENANCE_LABEL),
  provider: z.string().default(ACCESSIBILITY_PROVIDER_NAME),
  schemaVersion: z.literal(ACCESSIBILITY_SCHEMA_VERSION).default(ACCESSIBILITY_SCHEMA_VERSION),
  errorMessage: z.string().nullable().optional(),
  createdAt: isoDateTimeSchema.optional(),
  updatedAt: isoDateTimeSchema.optional(),
});
export type PageAccessibilityResult = z.infer<typeof pageAccessibilityResultSchema>;

/**
 * API Response envelope returning accessibility evaluations for both viewports
 */
export const auditAccessibilityResponseSchema = z.object({
  auditRunId: z.string().uuid(),
  monitoredPageId: z.string().uuid(),
  targetUrl: z.string().url(),
  mobile: pageAccessibilityResultSchema.nullable(),
  desktop: pageAccessibilityResultSchema.nullable(),
  provenance: z.literal(ACCESSIBILITY_PROVENANCE_LABEL).default(ACCESSIBILITY_PROVENANCE_LABEL),
});
export type AuditAccessibilityResponse = z.infer<typeof auditAccessibilityResponseSchema>;
