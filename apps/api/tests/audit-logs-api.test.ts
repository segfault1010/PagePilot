import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/http/app.js";
import { InMemoryAuditLogsStore } from "../src/audit-logs/audit-logs-store.js";
import { AuditLoggerService } from "../src/audit-logs/audit-logger-service.js";
import { UTF8_BOM } from "@pagepilot/contracts";

function createTestAppWithAuditLogs(auditStore: InMemoryAuditLogsStore) {
  const auditLogger = new AuditLoggerService(auditStore);

  // Authenticated mock workspaces
  const mockVerifyToken = async (token: string) => {
    if (token === "token-owner") {
      return { id: "user-owner", email: "owner@example.com" };
    }
    if (token === "token-admin") {
      return { id: "user-admin", email: "admin@example.com" };
    }
    if (token === "token-member") {
      return { id: "user-member", email: "member@example.com" };
    }
    if (token === "token-viewer") {
      return { id: "user-viewer", email: "viewer@example.com" };
    }
    if (token === "token-tenant-b") {
      return { id: "user-b", email: "owner-b@example.com" };
    }
    return null;
  };

  const mockResolveWorkspace = async (user: { id: string; email: string }) => {
    if (user.id === "user-b") {
      return {
        user: { id: user.id, email: user.email },
        profile: null,
        organization: {
          id: "org-tenant-b",
          name: "Tenant B Org",
          slug: "tenant-b",
          createdBy: user.id,
          createdAt: "2026-08-27T12:00:00.000Z",
          updatedAt: "2026-08-27T12:00:00.000Z",
        },
        membership: {
          id: "m-b",
          role: "owner" as const,
          organizationId: "org-tenant-b",
          userId: "user-b",
          createdAt: "2026-08-27T12:00:00.000Z",
          updatedAt: "2026-08-27T12:00:00.000Z",
        },
        role: "owner" as const,
      };
    }

    const role =
      user.id === "user-owner"
        ? ("owner" as const)
        : user.id === "user-admin"
        ? ("admin" as const)
        : user.id === "user-member"
        ? ("member" as const)
        : ("viewer" as const);

    return {
      user: { id: user.id, email: user.email },
      profile: null,
      organization: {
        id: "org-tenant-a",
        name: "Tenant A Org",
        slug: "tenant-a",
        createdBy: user.id,
        createdAt: "2026-08-27T12:00:00.000Z",
        updatedAt: "2026-08-27T12:00:00.000Z",
      },
      membership: {
        id: `m-${user.id}`,
        role,
        organizationId: "org-tenant-a",
        userId: user.id,
        createdAt: "2026-08-27T12:00:00.000Z",
        updatedAt: "2026-08-27T12:00:00.000Z",
      },
      role,
    };
  };

  return createApp({
    verifyToken: mockVerifyToken,
    resolveWorkspace: mockResolveWorkspace,
    auditLogger,
    getAuditLogStore: () => auditStore,
  });
}

describe("Tenant Audit Logs API (GET /api/workspace/audit-logs)", () => {
  it("allows organization owner and admin to retrieve audit logs", async () => {
    const auditStore = new InMemoryAuditLogsStore();
    await auditStore.log({
      organizationId: "org-tenant-a",
      actorUserId: "user-owner",
      actorRole: "owner",
      action: "project.created",
      entityType: "project",
      entityId: "p1",
      details: { name: "Project 1" },
    });

    const app = createTestAppWithAuditLogs(auditStore);

    // Owner access
    const ownerRes = await request(app)
      .get("/api/workspace/audit-logs")
      .set("Authorization", "Bearer token-owner");

    expect(ownerRes.status).toBe(200);
    expect(ownerRes.body.logs).toHaveLength(1);
    expect(ownerRes.body.logs[0].action).toBe("project.created");
    expect(ownerRes.body.total).toBe(1);

    // Admin access
    const adminRes = await request(app)
      .get("/api/workspace/audit-logs")
      .set("Authorization", "Bearer token-admin");

    expect(adminRes.status).toBe(200);
    expect(adminRes.body.logs).toHaveLength(1);
  });

  it("rejects non-administrative roles (member, viewer) with 403 Forbidden", async () => {
    const auditStore = new InMemoryAuditLogsStore();
    const app = createTestAppWithAuditLogs(auditStore);

    // Member rejected
    const memberRes = await request(app)
      .get("/api/workspace/audit-logs")
      .set("Authorization", "Bearer token-member");

    expect(memberRes.status).toBe(403);
    expect(memberRes.body.error.code).toBe("FORBIDDEN");

    // Viewer rejected
    const viewerRes = await request(app)
      .get("/api/workspace/audit-logs")
      .set("Authorization", "Bearer token-viewer");

    expect(viewerRes.status).toBe(403);
    expect(viewerRes.body.error.code).toBe("FORBIDDEN");
  });

  it("rejects unauthenticated requests with 401 Unauthorized", async () => {
    const auditStore = new InMemoryAuditLogsStore();
    const app = createTestAppWithAuditLogs(auditStore);

    const res = await request(app).get("/api/workspace/audit-logs");
    expect(res.status).toBe(401);
  });

  it("supports pagination (limit, offset) and filtering by action and date", async () => {
    const auditStore = new InMemoryAuditLogsStore();

    await auditStore.log({
      organizationId: "org-tenant-a",
      action: "page.created",
      entityType: "monitored_page",
      createdAt: "2026-09-01T10:00:00Z",
    });
    await auditStore.log({
      organizationId: "org-tenant-a",
      action: "member.invited",
      entityType: "member",
      createdAt: "2026-09-05T10:00:00Z",
    });
    await auditStore.log({
      organizationId: "org-tenant-a",
      action: "page.deleted",
      entityType: "monitored_page",
      createdAt: "2026-09-10T10:00:00Z",
    });

    const app = createTestAppWithAuditLogs(auditStore);

    // Action filter
    const actionRes = await request(app)
      .get("/api/workspace/audit-logs?action=member.invited")
      .set("Authorization", "Bearer token-owner");

    expect(actionRes.status).toBe(200);
    expect(actionRes.body.logs).toHaveLength(1);
    expect(actionRes.body.logs[0].action).toBe("member.invited");

    // Date range filter
    const dateRes = await request(app)
      .get("/api/workspace/audit-logs?startDate=2026-09-04T00:00:00Z&endDate=2026-09-06T00:00:00Z")
      .set("Authorization", "Bearer token-owner");

    expect(dateRes.status).toBe(200);
    expect(dateRes.body.logs).toHaveLength(1);
    expect(dateRes.body.logs[0].action).toBe("member.invited");

    // Pagination
    const pageRes = await request(app)
      .get("/api/workspace/audit-logs?limit=1&offset=1")
      .set("Authorization", "Bearer token-owner");

    expect(pageRes.status).toBe(200);
    expect(pageRes.body.logs).toHaveLength(1);
    expect(pageRes.body.total).toBe(3);
    expect(pageRes.body.limit).toBe(1);
    expect(pageRes.body.offset).toBe(1);
  });

  it("exports audit logs to RFC 4180 CSV with BOM when format=csv or Accept: text/csv", async () => {
    const auditStore = new InMemoryAuditLogsStore();
    await auditStore.log({
      organizationId: "org-tenant-a",
      action: "project.created",
      entityType: "project",
      entityId: "p1",
      details: { name: "Launch Site" },
    });

    const app = createTestAppWithAuditLogs(auditStore);

    // format=csv
    const csvRes = await request(app)
      .get("/api/workspace/audit-logs?format=csv")
      .set("Authorization", "Bearer token-owner");

    expect(csvRes.status).toBe(200);
    expect(csvRes.headers["content-type"]).toContain("text/csv");
    expect(csvRes.headers["content-disposition"]).toContain("attachment; filename=");
    expect(csvRes.text.startsWith(UTF8_BOM)).toBe(true);
    expect(csvRes.text).toContain("Log ID,Timestamp (UTC),Action,Actor ID");
    expect(csvRes.text).toContain("project.created");
    expect(csvRes.text).toContain("Launch Site");

    // Accept: text/csv header
    const acceptCsvRes = await request(app)
      .get("/api/workspace/audit-logs")
      .set("Authorization", "Bearer token-owner")
      .set("Accept", "text/csv");

    expect(acceptCsvRes.status).toBe(200);
    expect(acceptCsvRes.headers["content-type"]).toContain("text/csv");
    expect(acceptCsvRes.text.startsWith(UTF8_BOM)).toBe(true);
  });

  it("strictly enforces cross-tenant isolation (Tenant B cannot read Tenant A logs)", async () => {
    const auditStore = new InMemoryAuditLogsStore();
    await auditStore.log({
      organizationId: "org-tenant-a",
      action: "project.created",
      entityType: "project",
      details: { secret: "org-a-classified" },
    });

    const app = createTestAppWithAuditLogs(auditStore);

    // Tenant B owner requests audit logs
    const resB = await request(app)
      .get("/api/workspace/audit-logs")
      .set("Authorization", "Bearer token-tenant-b");

    expect(resB.status).toBe(200);
    expect(resB.body.logs).toHaveLength(0);
    expect(resB.body.total).toBe(0);
  });

  it("returns 405 Method Not Allowed on POST, PUT, PATCH, DELETE for /api/workspace/audit-logs", async () => {
    const auditStore = new InMemoryAuditLogsStore();
    const app = createTestAppWithAuditLogs(auditStore);

    for (const method of ["post", "put", "patch", "delete"] as const) {
      const res = await request(app)[method]("/api/workspace/audit-logs")
        .set("Authorization", "Bearer token-owner");

      expect(res.status).toBe(405);
      expect(res.body.error.code).toBe("METHOD_NOT_ALLOWED");
      expect(res.headers.allow).toBe("GET");
    }
  });
});
