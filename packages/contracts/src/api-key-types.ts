import { z } from "zod";

/**
 * Valid scopes for PagePilot programmatic API keys.
 */
export const API_KEY_SCOPES = [
  "audits:trigger",
  "audits:read",
  "projects:read",
] as const;

export const apiKeyScopeSchema = z.enum(API_KEY_SCOPES);
export type ApiKeyScope = z.infer<typeof apiKeyScopeSchema>;

export const API_KEY_STATUSES = ["active", "revoked", "expired"] as const;
export const apiKeyStatusSchema = z.enum(API_KEY_STATUSES);
export type ApiKeyStatus = z.infer<typeof apiKeyStatusSchema>;

/**
 * Execution mode for audit runs.
 */
export const AUDIT_RUN_EXECUTION_MODES = ["async", "sync"] as const;
export const auditRunExecutionModeSchema = z.enum(AUDIT_RUN_EXECUTION_MODES);
export type AuditRunExecutionMode = z.infer<typeof auditRunExecutionModeSchema>;

/**
 * Safe API key entity representation (zero plaintext secret or key hash).
 */
export const apiKeySchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  name: z.string().min(1).max(64),
  keyPrefix: z.string().min(8).max(24),
  scopes: z.array(apiKeyScopeSchema),
  createdByUserId: z.string().uuid().nullable().optional(),
  revokedByUserId: z.string().uuid().nullable().optional(),
  expiresAt: z.string().nullable().optional(),
  revokedAt: z.string().nullable().optional(),
  lastUsedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  status: apiKeyStatusSchema,
});

export type ApiKey = z.infer<typeof apiKeySchema>;

/**
 * Request payload to create a new API key.
 */
export const createApiKeyRequestSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Key name is required.")
    .max(64, "Key name must not exceed 64 characters."),
  scopes: z.array(apiKeyScopeSchema).min(1, "At least one scope is required."),
  expiresInDays: z
    .union([
      z.enum(["30", "90", "365", "never"]),
      z.literal(30).transform(() => "30" as const),
      z.literal(90).transform(() => "90" as const),
      z.literal(365).transform(() => "365" as const),
    ])
    .default("never"),
});

export type CreateApiKeyRequest = z.infer<typeof createApiKeyRequestSchema>;

/**
 * Response payload upon API key creation containing the one-time secret plaintext token.
 */
export const createApiKeyResponseSchema = z.object({
  apiKey: apiKeySchema,
  secretKey: z.string().min(16),
});

export type CreateApiKeyResponse = z.infer<typeof createApiKeyResponseSchema>;

/**
 * Response payload for listing API keys.
 */
export const listApiKeysResponseSchema = z.object({
  apiKeys: z.array(apiKeySchema),
});

export type ListApiKeysResponse = z.infer<typeof listApiKeysResponseSchema>;

/**
 * Response payload for revoking an API key.
 */
export const revokeApiKeyResponseSchema = z.object({
  apiKey: apiKeySchema,
});

export type RevokeApiKeyResponse = z.infer<typeof revokeApiKeyResponseSchema>;

/**
 * Programmatic Audit Trigger Request Schema (POST /api/v1/audits)
 */
export const programmaticAuditRequestSchema = z.object({
  url: z.string().url("A valid target URL is required."),
  projectId: z.string().uuid().optional(),
});

export type ProgrammaticAuditRequest = z.infer<typeof programmaticAuditRequestSchema>;

/**
 * Programmatic Audit Response Schema (POST /api/v1/audits & GET /api/v1/audits/:id)
 */
export const programmaticAuditResponseSchema = z.object({
  auditRun: z.object({
    id: z.string().uuid(),
    organizationId: z.string().uuid(),
    projectId: z.string().uuid(),
    monitoredPageId: z.string().uuid().nullable().optional(),
    targetUrl: z.string(),
    invocationType: z.string(),
    executionMode: auditRunExecutionModeSchema,
    status: z.enum(["requested", "queued", "running", "completed", "failed"]),
    startedAt: z.string().nullable().optional(),
    completedAt: z.string().nullable().optional(),
    failedAt: z.string().nullable().optional(),
    errorCode: z.string().nullable().optional(),
    errorMessage: z.string().nullable().optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
  }),
  report: z.record(z.string(), z.any()).nullable().optional(),
  isIdempotentReplay: z.boolean().optional(),
  statusUrl: z.string().optional(),
});

export type ProgrammaticAuditResponse = z.infer<typeof programmaticAuditResponseSchema>;

/**
 * Programmatic Audit List Query Schema (GET /api/v1/audits)
 */
export const programmaticAuditListQuerySchema = z.object({
  projectId: z.string().uuid().optional(),
  pageId: z.string().uuid().optional(),
  status: z.enum(["requested", "queued", "running", "completed", "failed"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ProgrammaticAuditListQuery = z.infer<typeof programmaticAuditListQuerySchema>;

/**
 * Programmatic Audit List Response Schema (GET /api/v1/audits)
 */
export const programmaticAuditListResponseSchema = z.object({
  audits: z.array(
    z.object({
      id: z.string().uuid(),
      monitoredPageId: z.string().uuid().nullable().optional(),
      projectId: z.string().uuid(),
      targetUrl: z.string(),
      status: z.enum(["requested", "queued", "running", "completed", "failed"]),
      invocationType: z.string(),
      executionMode: auditRunExecutionModeSchema,
      startedAt: z.string().nullable().optional(),
      completedAt: z.string().nullable().optional(),
      failedAt: z.string().nullable().optional(),
      errorCode: z.string().nullable().optional(),
      errorMessage: z.string().nullable().optional(),
      createdAt: z.string(),
    }),
  ),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
});

export type ProgrammaticAuditListResponse = z.infer<typeof programmaticAuditListResponseSchema>;

/**
 * Programmatic Project List Response Schema (GET /api/v1/projects)
 */
export const programmaticProjectListResponseSchema = z.object({
  projects: z.array(
    z.object({
      id: z.string().uuid(),
      name: z.string(),
      slug: z.string(),
      createdAt: z.string(),
      updatedAt: z.string(),
      pages: z.array(
        z.object({
          id: z.string().uuid(),
          canonicalUrl: z.string(),
          status: z.string(),
          latestOverallScore: z.number().nullable().optional(),
          createdAt: z.string(),
        }),
      ),
    }),
  ),
});

export type ProgrammaticProjectListResponse = z.infer<typeof programmaticProjectListResponseSchema>;
