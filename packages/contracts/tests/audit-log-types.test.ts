import { describe, expect, it } from "vitest";
import {
  AUDIT_LOG_ACTIONS,
  AUDIT_LOG_ENTITY_TYPES,
  auditLogActionSchema,
  auditLogEntityTypeSchema,
  auditLogListResponseSchema,
  auditLogQuerySchema,
  formatTenantAuditLogCsvRow,
  serializeTenantAuditLogsToCsv,
  tenantAuditLogOutboxEntrySchema,
  tenantAuditLogSchema,
  TENANT_AUDIT_LOGS_CSV_COLUMNS,
  UTF8_BOM,
} from "../src/index.js";
import type { TenantAuditLog } from "../src/index.js";

describe("Tenant Audit Log Contracts & Types", () => {
  it("defines all 15 required audit actions in taxonomy", () => {
    expect(AUDIT_LOG_ACTIONS).toEqual([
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
    ]);

    for (const action of AUDIT_LOG_ACTIONS) {
      expect(auditLogActionSchema.safeParse(action).success).toBe(true);
    }
    expect(auditLogActionSchema.safeParse("invalid.action").success).toBe(false);
  });

  it("defines standard entity types", () => {
    expect(AUDIT_LOG_ENTITY_TYPES).toContain("project");
    expect(AUDIT_LOG_ENTITY_TYPES).toContain("monitored_page");
    expect(AUDIT_LOG_ENTITY_TYPES).toContain("member");
    expect(AUDIT_LOG_ENTITY_TYPES).toContain("integration");
    expect(AUDIT_LOG_ENTITY_TYPES).toContain("share_link");
    expect(AUDIT_LOG_ENTITY_TYPES).toContain("api_key");
    expect(AUDIT_LOG_ENTITY_TYPES).toContain("subscription");
    expect(AUDIT_LOG_ENTITY_TYPES).toContain("workspace");
    expect(auditLogEntityTypeSchema.safeParse("project").success).toBe(true);
    expect(auditLogEntityTypeSchema.safeParse("workspace").success).toBe(true);
  });

  it("validates valid tenantAuditLog entries with and without actor details", () => {
    const userLog: TenantAuditLog = {
      id: "a0000000-0000-4000-8000-000000000001",
      organization_id: "b0000000-0000-4000-8000-000000000001",
      actor_user_id: "c0000000-0000-4000-8000-000000000001",
      actor_role: "admin",
      action: "project.created",
      entity_type: "project",
      entity_id: "d0000000-0000-4000-8000-000000000001",
      details: { name: "Marketing Site", domain: "example.com" },
      ip_address: "192.0.2.1",
      user_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
      created_at: new Date().toISOString(),
    };
    expect(tenantAuditLogSchema.safeParse(userLog).success).toBe(true);

    // System event with nullable actor and entity
    const systemLog: TenantAuditLog = {
      id: "a0000000-0000-4000-8000-000000000002",
      organization_id: "b0000000-0000-4000-8000-000000000001",
      actor_user_id: null,
      actor_role: "system",
      action: "billing.subscription_changed",
      entity_type: "subscription",
      entity_id: "sub_12345",
      details: { previousPlan: "free", newPlan: "pro", status: "active" },
      ip_address: null,
      user_agent: "Stripe-Webhook/v1",
      created_at: new Date().toISOString(),
    };
    expect(tenantAuditLogSchema.safeParse(systemLog).success).toBe(true);
  });

  it("rejects malformed tenantAuditLog entries", () => {
    const invalidAction = {
      id: "a0000000-0000-4000-8000-000000000001",
      organization_id: "b0000000-0000-4000-8000-000000000001",
      actor_user_id: null,
      actor_role: null,
      action: "database.dropped", // not allowed
      entity_type: "db",
      entity_id: null,
      details: {},
      ip_address: null,
      user_agent: null,
      created_at: new Date().toISOString(),
    };
    expect(tenantAuditLogSchema.safeParse(invalidAction).success).toBe(false);
  });

  it("validates auditLogQuerySchema with defaults and coercion", () => {
    const emptyQuery = auditLogQuerySchema.parse({});
    expect(emptyQuery.limit).toBe(50);
    expect(emptyQuery.offset).toBe(0);
    expect(emptyQuery.format).toBe("json");

    const customQuery = auditLogQuerySchema.parse({
      action: "member.invited",
      entityType: "member",
      startDate: "2026-09-01T00:00:00Z",
      endDate: "2026-09-30T23:59:59Z",
      limit: "25",
      offset: "10",
      format: "csv",
    });
    expect(customQuery.action).toBe("member.invited");
    expect(customQuery.entityType).toBe("member");
    expect(customQuery.limit).toBe(25);
    expect(customQuery.offset).toBe(10);
    expect(customQuery.format).toBe("csv");
  });

  it("validates auditLogListResponseSchema envelope", () => {
    const response = {
      logs: [
        {
          id: "a0000000-0000-4000-8000-000000000001",
          organization_id: "b0000000-0000-4000-8000-000000000001",
          actor_user_id: null,
          actor_role: null,
          action: "project.created",
          entity_type: "project",
          entity_id: "p1",
          details: {},
          ip_address: null,
          user_agent: null,
          created_at: "2026-09-07T12:00:00Z",
        },
      ],
      total: 1,
      limit: 50,
      offset: 0,
    };
    expect(auditLogListResponseSchema.safeParse(response).success).toBe(true);
  });

  it("validates tenantAuditLogOutboxEntrySchema", () => {
    const outboxEntry = {
      id: "a0000000-0000-4000-8000-000000000001",
      organization_id: "b0000000-0000-4000-8000-000000000001",
      payload: { action: "page.created", pageId: "123" },
      attempts: 1,
      last_error: "Connection timeout",
      next_retry_at: "2026-09-07T12:05:00Z",
      status: "pending",
      created_at: "2026-09-07T12:00:00Z",
      updated_at: "2026-09-07T12:01:00Z",
    };
    expect(tenantAuditLogOutboxEntrySchema.safeParse(outboxEntry).success).toBe(true);
  });

  it("exports tenant audit logs into RFC 4180 CSV with UTF-8 BOM and formula sanitization", () => {
    const log1: TenantAuditLog = {
      id: "11111111-1111-4111-8111-111111111111",
      organization_id: "org-1",
      actor_user_id: "user-1",
      actor_role: "owner",
      action: "page.created",
      entity_type: "monitored_page",
      entity_id: "page-1",
      details: { url: "https://example.com/promo" },
      ip_address: "10.0.0.1",
      user_agent: "Chrome/128",
      created_at: "2026-09-07T10:00:00Z",
    };

    // Log with potential formula injection in details and actor
    const logWithFormula: TenantAuditLog = {
      id: "22222222-2222-4222-8222-222222222222",
      organization_id: "org-1",
      actor_user_id: null,
      actor_role: "system",
      action: "member.invited",
      entity_type: "member",
      entity_id: "=CMD|' /C calc'!A0",
      details: { email: "=SUM(A1:A10)", role: "member" },
      ip_address: "+123.456.789",
      user_agent: "@malicious-agent",
      created_at: "2026-09-07T11:00:00Z",
    };

    const row1 = formatTenantAuditLogCsvRow(log1);
    expect(row1).toEqual([
      "11111111-1111-4111-8111-111111111111",
      "2026-09-07T10:00:00Z",
      "page.created",
      "user-1",
      "owner",
      "monitored_page",
      "page-1",
      "10.0.0.1",
      "Chrome/128",
      JSON.stringify({ url: "https://example.com/promo" }),
    ]);

    const csvOutput = serializeTenantAuditLogsToCsv([log1, logWithFormula]);

    // Must start with UTF-8 BOM
    expect(csvOutput.startsWith(UTF8_BOM)).toBe(true);

    // Must include all header columns
    for (const col of TENANT_AUDIT_LOGS_CSV_COLUMNS) {
      expect(csvOutput).toContain(col);
    }

    // Formula injection characters (=, +, @) must be neutralized with leading single quote (')
    expect(csvOutput).toContain("\"'=CMD");
    expect(csvOutput).toContain("\"'+123.456.789\"");
    expect(csvOutput).toContain("\"'@malicious-agent\"");
  });
});
