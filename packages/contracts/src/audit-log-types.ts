import { z } from "zod";

/**
 * Standardized security and business-critical actions captured in tenant audit logs.
 */
export const AUDIT_LOG_ACTIONS = [
  "member.invited",
  "member.removed",
  "project.created",
  "project.deleted",
  "page.created",
  "page.deleted",
  "integration.created",
  "integration.deleted",
  "share_link.created",
  "share_link.revoked",
  "api_key.created",
  "api_key.revoked",
  "billing.subscription_changed",
  "workspace.exported",
  "workspace.deletion_requested",
] as const;

export type AuditLogAction = (typeof AUDIT_LOG_ACTIONS)[number];

export const auditLogActionSchema = z.enum(AUDIT_LOG_ACTIONS);

/**
 * Entity types referenced in tenant audit logs.
 */
export const AUDIT_LOG_ENTITY_TYPES = [
  "member",
  "project",
  "monitored_page",
  "integration",
  "share_link",
  "api_key",
  "subscription",
  "workspace",
] as const;

export type AuditLogEntityType = (typeof AUDIT_LOG_ENTITY_TYPES)[number];

export const auditLogEntityTypeSchema = z.enum(AUDIT_LOG_ENTITY_TYPES);

/**
 * Schema for an immutable tenant audit log entry.
 */
export const tenantAuditLogSchema = z.object({
  id: z.string().uuid(),
  organization_id: z.string().uuid(),
  actor_user_id: z.string().uuid().nullable(),
  actor_role: z.enum(["owner", "admin", "member", "viewer", "system"]).nullable(),
  action: auditLogActionSchema,
  entity_type: z.string().min(1).max(64),
  entity_id: z.string().nullable(),
  details: z.record(z.string(), z.unknown()),
  ip_address: z.string().nullable(),
  user_agent: z.string().nullable(),
  created_at: z.string().datetime(),
});

export type TenantAuditLog = z.infer<typeof tenantAuditLogSchema>;

/**
 * Query filter parameters for retrieving workspace audit logs.
 */
export const auditLogQuerySchema = z.object({
  action: auditLogActionSchema.optional(),
  entityType: z.string().max(64).optional(),
  startDate: z.string().datetime().optional(),
  endDate: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  format: z.enum(["json", "csv"]).default("json"),
});

export type AuditLogQuery = z.infer<typeof auditLogQuerySchema>;

/**
 * Response schema for paginated audit log queries.
 */
export const auditLogListResponseSchema = z.object({
  logs: z.array(tenantAuditLogSchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
});

export type AuditLogListResponse = z.infer<typeof auditLogListResponseSchema>;

/**
 * Schema for an entry in the durable audit log outbox.
 */
export const tenantAuditLogOutboxEntrySchema = z.object({
  id: z.string().uuid(),
  organization_id: z.string().uuid(),
  payload: z.record(z.string(), z.unknown()),
  attempts: z.number().int().nonnegative(),
  last_error: z.string().nullable(),
  next_retry_at: z.string().datetime(),
  status: z.enum(["pending", "processing", "failed"]),
  created_at: z.string().datetime(),
  updated_at: z.string().datetime(),
});

export type TenantAuditLogOutboxEntry = z.infer<typeof tenantAuditLogOutboxEntrySchema>;
