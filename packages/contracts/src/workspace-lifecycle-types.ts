import { z } from "zod";
import { isoDateTimeSchema } from "./audit-types.js";

/**
 * Current schema version for Workspace Data Export archives.
 * Follows semantic versioning.
 */
export const WORKSPACE_EXPORT_SCHEMA_VERSION = "1.0.0";

/**
 * Closed set of states for the durable workspace deletion state machine.
 */
export const WORKSPACE_DELETION_STATES = [
  "pending",
  "canceling_billing",
  "purging_database",
  "cleaning_storage",
  "completed",
  "failed",
] as const;

export type WorkspaceDeletionState = (typeof WORKSPACE_DELETION_STATES)[number];

// ============================================================================
// 1. WORKSPACE DATA EXPORT SCHEMAS
// ============================================================================

export const workspaceExportMetadataSchema = z.object({
  version: z.literal(WORKSPACE_EXPORT_SCHEMA_VERSION),
  exportedAt: isoDateTimeSchema,
  organizationId: z.string().uuid(),
  organizationName: z.string().min(1),
  organizationSlug: z.string().min(1),
  exporterUserId: z.string().uuid(),
  resourceCounts: z.record(z.string(), z.number().int().nonnegative()),
  notice: z.string().default(
    "Structured tenant data export with visual evidence metadata. Binary screenshot image files are not bundled."
  ),
});

export type WorkspaceExportMetadata = z.infer<typeof workspaceExportMetadataSchema>;

export const organizationExportSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export type OrganizationExport = z.infer<typeof organizationExportSchema>;

export const memberExportSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  role: z.enum(["owner", "admin", "member", "viewer"]),
  email: z.string().email(),
  fullName: z.string().nullable().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export type MemberExport = z.infer<typeof memberExportSchema>;

export const projectExportSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  name: z.string(),
  domain: z.string().nullable().optional(),
  timezone: z.string(),
  goals: z.string().nullable().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export type ProjectExport = z.infer<typeof projectExportSchema>;

export const monitoredPageExportSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  organizationId: z.string().uuid(),
  canonicalUrl: z.string(),
  cadence: z.enum(["weekly", "manual"]),
  status: z.enum(["active", "paused", "archived"]),
  tags: z.array(z.string()),
  latestAuditRunId: z.string().uuid().nullable().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export type MonitoredPageExport = z.infer<typeof monitoredPageExportSchema>;

export const auditRunExportSchema = z.object({
  id: z.string().uuid(),
  monitoredPageId: z.string().uuid(),
  projectId: z.string().uuid(),
  organizationId: z.string().uuid(),
  invocationType: z.enum(["manual", "scheduled"]),
  status: z.enum(["requested", "queued", "running", "completed", "failed"]),
  targetUrl: z.string(),
  finalUrl: z.string().nullable().optional(),
  startedAt: isoDateTimeSchema.nullable().optional(),
  completedAt: isoDateTimeSchema.nullable().optional(),
  failedAt: isoDateTimeSchema.nullable().optional(),
  errorCode: z.string().nullable().optional(),
  errorMessage: z.string().nullable().optional(),
  retryable: z.boolean().nullable().optional(),
  modelVersion: z.string(),
  checkVersion: z.string(),
  promptVersion: z.string(),
  scoringVersion: z.string(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export type AuditRunExport = z.infer<typeof auditRunExportSchema>;

export const auditReportExportSchema = z.object({
  id: z.string().uuid(),
  auditRunId: z.string().uuid(),
  monitoredPageId: z.string().uuid(),
  projectId: z.string().uuid(),
  organizationId: z.string().uuid(),
  schemaVersion: z.string(),
  modelIdentifier: z.string(),
  checkVersion: z.string(),
  scoringVersion: z.string(),
  summary: z.string(),
  overallScore: z.number().int().min(0).max(100),
  scoreConfidence: z.enum(["blended", "ai-led"]),
  reportPayload: z.record(z.string(), z.any()),
  createdAt: isoDateTimeSchema,
});

export type AuditReportExport = z.infer<typeof auditReportExportSchema>;

export const scoreSnapshotExportSchema = z.object({
  id: z.string().uuid(),
  auditReportId: z.string().uuid(),
  auditRunId: z.string().uuid(),
  monitoredPageId: z.string().uuid(),
  projectId: z.string().uuid(),
  organizationId: z.string().uuid(),
  category: z.enum([
    "clarity",
    "visualHierarchy",
    "ctaEffectiveness",
    "copy",
    "accessibility",
    "mobileUx",
    "trustCredibility",
  ]),
  score: z.number().int().min(0).max(100),
  confidence: z.enum(["blended", "ai-led"]),
  explanation: z.string(),
  severity: z.enum(["low", "medium", "high"]),
  scoringVersion: z.string(),
  createdAt: isoDateTimeSchema,
});

export type ScoreSnapshotExport = z.infer<typeof scoreSnapshotExportSchema>;

export const findingExportSchema = z.object({
  id: z.string().uuid(),
  auditReportId: z.string().uuid(),
  auditRunId: z.string().uuid(),
  monitoredPageId: z.string().uuid(),
  projectId: z.string().uuid(),
  organizationId: z.string().uuid(),
  findingType: z.enum(["top_problem", "category_finding"]),
  category: z.enum([
    "clarity",
    "visualHierarchy",
    "ctaEffectiveness",
    "copy",
    "accessibility",
    "mobileUx",
    "trustCredibility",
  ]),
  title: z.string(),
  severity: z.enum(["low", "medium", "high"]),
  evidence: z.string(),
  basis: z.enum(["observed", "inferred"]),
  signalIds: z.array(z.string()),
  recommendation: z.string(),
  displayOrder: z.number().int(),
  workStatus: z.enum(["open", "in_progress", "resolved", "dismissed"]),
  resolvedAt: isoDateTimeSchema.nullable().optional(),
  createdAt: isoDateTimeSchema,
});

export type FindingExport = z.infer<typeof findingExportSchema>;

export const recommendationExportSchema = z.object({
  id: z.string().uuid(),
  auditReportId: z.string().uuid(),
  auditRunId: z.string().uuid(),
  monitoredPageId: z.string().uuid(),
  projectId: z.string().uuid(),
  organizationId: z.string().uuid(),
  recommendationType: z.enum(["quick_win", "detailed"]),
  category: z
    .enum([
      "clarity",
      "visualHierarchy",
      "ctaEffectiveness",
      "copy",
      "accessibility",
      "mobileUx",
      "trustCredibility",
    ])
    .nullable()
    .optional(),
  title: z.string(),
  detail: z.string(),
  displayOrder: z.number().int(),
  createdAt: isoDateTimeSchema,
});

export type RecommendationExport = z.infer<typeof recommendationExportSchema>;

export const alertExportSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  projectId: z.string().uuid(),
  monitoredPageId: z.string().uuid(),
  auditRunId: z.string().uuid(),
  ruleType: z.string(),
  severity: z.enum(["low", "medium", "high"]),
  status: z.enum(["pending", "delivered", "failed", "suppressed"]),
  reasons: z.array(z.any()),
  context: z.record(z.string(), z.any()),
  dedupKey: z.string(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export type AlertExport = z.infer<typeof alertExportSchema>;

export const alertDeliveryExportSchema = z.object({
  id: z.string().uuid(),
  alertId: z.string().uuid(),
  organizationId: z.string().uuid(),
  channel: z.enum(["email", "slack", "webhook"]),
  recipient: z.string(),
  deliveryKey: z.string(),
  status: z.enum(["delivered", "failed", "skipped"]),
  errorMessage: z.string().nullable().optional(),
  attemptCount: z.number().int(),
  deliveredAt: isoDateTimeSchema.nullable().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export type AlertDeliveryExport = z.infer<typeof alertDeliveryExportSchema>;

export const workItemExportSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  projectId: z.string().uuid(),
  monitoredPageId: z.string().uuid(),
  findingId: z.string().uuid().nullable().optional(),
  recommendationId: z.string().uuid().nullable().optional(),
  sourceType: z.enum(["finding", "recommendation"]),
  title: z.string(),
  description: z.string(),
  category: z.string(),
  severity: z.enum(["low", "medium", "high"]),
  status: z.enum(["open", "in_progress", "resolved", "dismissed"]),
  assigneeId: z.string().uuid().nullable().optional(),
  resolutionRationale: z.string().nullable().optional(),
  tags: z.array(z.string()),
  notes: z.string().nullable().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export type WorkItemExport = z.infer<typeof workItemExportSchema>;

export const workItemActivityExportSchema = z.object({
  id: z.string().uuid(),
  workItemId: z.string().uuid(),
  organizationId: z.string().uuid(),
  actorId: z.string().uuid().nullable().optional(),
  activityType: z.string(),
  previousStatus: z.string().nullable().optional(),
  newStatus: z.string().nullable().optional(),
  details: z.record(z.string(), z.any()),
  createdAt: isoDateTimeSchema,
});

export type WorkItemActivityExport = z.infer<typeof workItemActivityExportSchema>;

/**
 * Report share link export: token_hash is strictly excluded.
 */
export const reportShareLinkExportSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  projectId: z.string().uuid(),
  monitoredPageId: z.string().uuid(),
  auditRunId: z.string().uuid(),
  auditReportId: z.string().uuid(),
  expiresAt: isoDateTimeSchema,
  revokedAt: isoDateTimeSchema.nullable().optional(),
  lastAccessedAt: isoDateTimeSchema.nullable().optional(),
  accessCount: z.number().int().nonnegative(),
  createdAt: isoDateTimeSchema,
});

export type ReportShareLinkExport = z.infer<typeof reportShareLinkExportSchema>;

/**
 * Integration export: encrypted_credentials is strictly excluded.
 */
export const integrationConnectionExportSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  projectId: z.string().uuid().nullable().optional(),
  provider: z.enum(["slack", "webhook"]),
  name: z.string(),
  status: z.enum(["active", "disabled"]),
  events: z.array(z.string()),
  config: z.record(z.string(), z.any()).nullable().optional(),
  maskedTargetUrl: z.string().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export type IntegrationConnectionExport = z.infer<typeof integrationConnectionExportSchema>;

export const pageAnalyticsSnapshotExportSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  projectId: z.string().uuid(),
  monitoredPageId: z.string().uuid(),
  source: z.string(),
  provenance: z.literal("IMPORTED DATA"),
  periodStart: isoDateTimeSchema,
  periodEnd: isoDateTimeSchema,
  sessions: z.number().int().nonnegative(),
  uniqueVisitors: z.number().int().nonnegative().nullable().optional(),
  conversions: z.number().int().nonnegative(),
  conversionRate: z.number().min(0).max(100),
  bounceRate: z.number().min(0).max(100).nullable().optional(),
  averageDurationSeconds: z.number().nonnegative().nullable().optional(),
  exposureTier: z.enum(["high_exposure", "medium_exposure", "low_exposure", "unknown"]),
  metadata: z.record(z.string(), z.any()).nullable().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export type PageAnalyticsSnapshotExport = z.infer<typeof pageAnalyticsSnapshotExportSchema>;

/**
 * Screenshot export: metadata and perceptual hashes only.
 * Raw image binaries are not bundled in JSON export.
 */
export const auditScreenshotExportSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  projectId: z.string().uuid(),
  monitoredPageId: z.string().uuid(),
  auditRunId: z.string().uuid(),
  auditReportId: z.string().uuid().nullable().optional(),
  deviceType: z.enum(["desktop", "mobile"]),
  captureType: z.enum(["viewport", "full_page"]),
  storagePath: z.string(),
  storageBucket: z.string(),
  fileSizeBytes: z.number().int().positive(),
  mimeType: z.enum(["image/webp", "image/png", "image/jpeg"]),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  capturedAt: isoDateTimeSchema,
  perceptualHash: z.string().nullable().optional(),
  blockHashes: z.record(z.string(), z.any()).nullable().optional(),
  createdAt: isoDateTimeSchema,
});

export type AuditScreenshotExport = z.infer<typeof auditScreenshotExportSchema>;

export const visualAnalysisReviewExportSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  projectId: z.string().uuid(),
  monitoredPageId: z.string().uuid(),
  auditRunId: z.string().uuid(),
  auditReportId: z.string().uuid().nullable().optional(),
  schemaVersion: z.string(),
  promptVersion: z.string(),
  modelName: z.string(),
  provenance: z.literal("VISION-ASSISTED AI REVIEW"),
  executiveSummary: z.string(),
  dimensions: z.record(z.string(), z.any()),
  findings: z.array(z.any()),
  metadata: z.record(z.string(), z.any()).nullable().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export type VisualAnalysisReviewExport = z.infer<typeof visualAnalysisReviewExportSchema>;

export const visualDiffResultExportSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  projectId: z.string().uuid(),
  monitoredPageId: z.string().uuid(),
  currentAuditRunId: z.string().uuid(),
  baselineAuditRunId: z.string().uuid().nullable().optional(),
  currentScreenshotId: z.string().uuid(),
  baselineScreenshotId: z.string().uuid().nullable().optional(),
  deviceType: z.enum(["desktop", "mobile"]),
  captureType: z.enum(["viewport", "full_page"]),
  changeScore: z.number().min(0).max(100),
  heroZoneChange: z.number().min(0).max(100),
  bodyZoneChange: z.number().min(0).max(100),
  footerZoneChange: z.number().min(0).max(100),
  heightDeltaPx: z.number().int(),
  heightDeltaPercent: z.number(),
  meaningfulChange: z.boolean(),
  changeSeverity: z.enum(["negligible", "minor", "moderate", "significant", "major"]),
  reasons: z.array(z.string()),
  status: z.enum(["completed", "baseline", "failed", "skipped"]),
  blockDiffs: z.record(z.string(), z.any()).nullable().optional(),
  createdAt: isoDateTimeSchema,
});

export type VisualDiffResultExport = z.infer<typeof visualDiffResultExportSchema>;

export const pagePerformanceMetricExportSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  projectId: z.string().uuid(),
  monitoredPageId: z.string().uuid(),
  auditRunId: z.string().uuid(),
  auditReportId: z.string().uuid().nullable().optional(),
  strategy: z.enum(["mobile", "desktop"]),
  status: z.enum(["completed", "failed", "unavailable"]),
  performanceScore: z.number().min(0).max(100).nullable().optional(),
  labMetrics: z.record(z.string(), z.any()).nullable().optional(),
  fieldMetrics: z.record(z.string(), z.any()).nullable().optional(),
  opportunities: z.array(z.any()).nullable().optional(),
  provenance: z.literal("MEASURED PERFORMANCE EVIDENCE"),
  provider: z.string(),
  schemaVersion: z.string(),
  errorMessage: z.string().nullable().optional(),
  createdAt: isoDateTimeSchema,
});

export type PagePerformanceMetricExport = z.infer<typeof pagePerformanceMetricExportSchema>;

export const accessibilityEvaluationExportSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  projectId: z.string().uuid(),
  monitoredPageId: z.string().uuid(),
  auditRunId: z.string().uuid(),
  strategy: z.enum(["mobile", "desktop"]),
  status: z.enum(["completed", "failed", "unavailable"]),
  criticalCount: z.number().int().nonnegative(),
  seriousCount: z.number().int().nonnegative(),
  moderateCount: z.number().int().nonnegative(),
  minorCount: z.number().int().nonnegative(),
  unknownCount: z.number().int().nonnegative(),
  totalViolations: z.number().int().nonnegative(),
  passesCount: z.number().int().nonnegative(),
  incompleteCount: z.number().int().nonnegative(),
  provenance: z.literal("AUTOMATED ACCESSIBILITY EVIDENCE"),
  schemaVersion: z.string(),
  errorMessage: z.string().nullable().optional(),
  createdAt: isoDateTimeSchema,
});

export type AccessibilityEvaluationExport = z.infer<typeof accessibilityEvaluationExportSchema>;

export const accessibilityEvidenceExportSchema = z.object({
  id: z.string().uuid(),
  evaluationId: z.string().uuid(),
  organizationId: z.string().uuid(),
  ruleId: z.string(),
  impact: z.enum(["critical", "serious", "moderate", "minor", "unknown"]),
  description: z.string(),
  helpText: z.string(),
  helpUrl: z.string(),
  tags: z.array(z.string()),
  nodesCount: z.number().int().nonnegative(),
  nodeSnippets: z.array(z.any()),
  createdAt: isoDateTimeSchema,
});

export type AccessibilityEvidenceExport = z.infer<typeof accessibilityEvidenceExportSchema>;

export const subscriptionExportSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  planId: z.enum(["free", "pro", "team", "enterprise"]),
  status: z.enum([
    "trialing",
    "active",
    "past_due",
    "canceled",
    "unpaid",
    "incomplete",
    "incomplete_expired",
    "paused",
  ]),
  billingCycle: z.enum(["monthly", "annual"]).nullable().optional(),
  currentPeriodStart: isoDateTimeSchema.nullable().optional(),
  currentPeriodEnd: isoDateTimeSchema.nullable().optional(),
  cancelAtPeriodEnd: z.boolean(),
  canceledAt: isoDateTimeSchema.nullable().optional(),
  trialStart: isoDateTimeSchema.nullable().optional(),
  trialEnd: isoDateTimeSchema.nullable().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export type SubscriptionExport = z.infer<typeof subscriptionExportSchema>;

export const usageRecordExportSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  metric: z.enum(["audit_runs"]),
  quantity: z.number().int().nonnegative(),
  periodStart: isoDateTimeSchema,
  periodEnd: isoDateTimeSchema,
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export type UsageRecordExport = z.infer<typeof usageRecordExportSchema>;

export const tenantAuditLogExportSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  actorUserId: z.string().uuid().nullable().optional(),
  actorRole: z.enum(["owner", "admin", "member", "viewer", "system"]).nullable().optional(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable().optional(),
  details: z.record(z.string(), z.any()),
  ipAddress: z.string().nullable().optional(),
  userAgent: z.string().nullable().optional(),
  createdAt: isoDateTimeSchema,
});

export type TenantAuditLogExport = z.infer<typeof tenantAuditLogExportSchema>;

export const apiKeyExportSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  name: z.string(),
  keyPrefix: z.string(),
  scopes: z.array(z.string()),
  createdByUserId: z.string().uuid().nullable().optional(),
  revokedByUserId: z.string().uuid().nullable().optional(),
  expiresAt: isoDateTimeSchema.nullable().optional(),
  revokedAt: isoDateTimeSchema.nullable().optional(),
  lastUsedAt: isoDateTimeSchema.nullable().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export type ApiKeyExport = z.infer<typeof apiKeyExportSchema>;

/**
 * Complete Top-Level Workspace Export Payload Schema.
 * Encompasses all 26 tenant-owned tables and export metadata.
 */
export const workspaceExportPayloadSchema = z.object({
  exportMetadata: workspaceExportMetadataSchema,
  organization: organizationExportSchema,
  members: z.array(memberExportSchema),
  projects: z.array(projectExportSchema),
  monitoredPages: z.array(monitoredPageExportSchema),
  auditRuns: z.array(auditRunExportSchema),
  auditReports: z.array(auditReportExportSchema),
  scoreSnapshots: z.array(scoreSnapshotExportSchema),
  findings: z.array(findingExportSchema),
  recommendations: z.array(recommendationExportSchema),
  alerts: z.array(alertExportSchema),
  alertDeliveries: z.array(alertDeliveryExportSchema),
  workItems: z.array(workItemExportSchema),
  workItemActivities: z.array(workItemActivityExportSchema),
  reportShareLinks: z.array(reportShareLinkExportSchema),
  integrations: z.array(integrationConnectionExportSchema),
  analyticsSnapshots: z.array(pageAnalyticsSnapshotExportSchema),
  screenshots: z.array(auditScreenshotExportSchema),
  visualAnalysisReviews: z.array(visualAnalysisReviewExportSchema),
  visualDiffResults: z.array(visualDiffResultExportSchema),
  performanceMetrics: z.array(pagePerformanceMetricExportSchema),
  accessibilityEvaluations: z.array(accessibilityEvaluationExportSchema),
  accessibilityEvidence: z.array(accessibilityEvidenceExportSchema),
  subscriptions: z.array(subscriptionExportSchema),
  usageRecords: z.array(usageRecordExportSchema),
  auditLogs: z.array(tenantAuditLogExportSchema),
  apiKeys: z.array(apiKeyExportSchema).default([]),
});

export type WorkspaceExportPayload = z.infer<typeof workspaceExportPayloadSchema>;
export type WorkspaceExportData = WorkspaceExportPayload;

// ============================================================================
// 2. WORKSPACE DELETION REQUEST & STATE MACHINE SCHEMAS
// ============================================================================

export const deleteWorkspaceRequestSchema = z.object({
  confirmSlug: z.string().min(1, "Workspace slug confirmation is required."),
  confirmationText: z.literal("DELETE WORKSPACE", {
    message: 'You must type "DELETE WORKSPACE" exactly to confirm.',
  }),
});

export type DeleteWorkspaceRequest = z.infer<typeof deleteWorkspaceRequestSchema>;

export const deleteWorkspaceResponseSchema = z.object({
  success: z.boolean(),
  status: z.enum(WORKSPACE_DELETION_STATES),
  jobId: z.string().uuid(),
  message: z.string(),
});

export type DeleteWorkspaceResponse = z.infer<typeof deleteWorkspaceResponseSchema>;

export const workspaceDeletionJobSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  organizationSlug: z.string(),
  actorUserId: z.string().uuid(),
  stripeSubscriptionId: z.string().nullable().optional(),
  stripeCustomerId: z.string().nullable().optional(),
  state: z.enum(WORKSPACE_DELETION_STATES),
  leaseToken: z.string().uuid(),
  leaseExpiresAt: isoDateTimeSchema.nullable().optional(),
  attempts: z.number().int().nonnegative(),
  lastError: z.string().nullable().optional(),
  storageObjectsDeleted: z.number().int().nonnegative(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export type WorkspaceDeletionJob = z.infer<typeof workspaceDeletionJobSchema>;

export const claimedWorkspaceDeletionJobSchema = z.object({
  jobId: z.string().uuid(),
  organizationId: z.string().uuid(),
  organizationSlug: z.string(),
  actorUserId: z.string().uuid(),
  stripeSubscriptionId: z.string().nullable().optional(),
  stripeCustomerId: z.string().nullable().optional(),
  state: z.enum(WORKSPACE_DELETION_STATES),
  leaseToken: z.string().uuid(),
  attempts: z.number().int().nonnegative(),
});

export type ClaimedWorkspaceDeletionJob = z.infer<typeof claimedWorkspaceDeletionJobSchema>;

