import { describe, expect, it } from "vitest";
import {
  AuditLoggerService,
  sanitizeAuditDetails,
} from "../src/audit-logs/audit-logger-service.js";
import { InMemoryAuditLogsStore } from "../src/audit-logs/audit-logs-store.js";

describe("AuditLoggerService & Sanitization", () => {
  describe("sanitizeAuditDetails", () => {
    it("redacts sensitive keys including password, token, secret, apiKey, auth, and signatures", () => {
      const dirty = {
        name: "Test Project",
        password: "SuperSecretPassword123!",
        api_key: "pp_live_abcdef123456789",
        authToken: "bearer eyJhbGciOi...",
        clientSecret: "sk_live_998877",
        signatureHeader: "sha256=123456",
        credentials: {
          webhookSecret: "whsec_test_secret",
          nestedKey: "sensitive-private-key",
          publicInfo: "safe-text",
        },
        tokensList: ["tok_1", "tok_2"],
        safeArray: ["apple", "banana"],
      };

      const clean = sanitizeAuditDetails(dirty);

      expect(clean.name).toBe("Test Project");
      expect(clean.password).toBe("[REDACTED]");
      expect(clean.api_key).toBe("[REDACTED]");
      expect(clean.authToken).toBe("[REDACTED]");
      expect(clean.clientSecret).toBe("[REDACTED]");
      expect(clean.signatureHeader).toBe("[REDACTED]");

      const nested = clean.credentials as Record<string, unknown>;
      expect(nested.webhookSecret).toBe("[REDACTED]");
      expect(nested.nestedKey).toBe("[REDACTED]");
      expect(nested.publicInfo).toBe("safe-text");

      expect(clean.tokensList).toBe("[REDACTED]");
      expect(clean.safeArray).toEqual(["apple", "banana"]);
    });

    it("truncates extremely long strings in details to 1000 characters", () => {
      const longString = "A".repeat(1500);
      const sanitized = sanitizeAuditDetails({ payload: longString });
      const str = sanitized.payload as string;
      expect(str.length).toBeLessThan(1100);
      expect(str).toContain("...[TRUNCATED]");
    });
  });

  describe("AuditLoggerService logging and durability", () => {
    it("successfully logs an audit event when primary store is operational", async () => {
      const store = new InMemoryAuditLogsStore();
      const service = new AuditLoggerService(store);

      const log = await service.log({
        organizationId: "org-123",
        actorUserId: "user-456",
        actorRole: "owner",
        action: "project.created",
        entityType: "project",
        entityId: "proj-789",
        details: { name: "Growth App", secretToken: "dont-log-me" },
        ipAddress: "192.168.1.1",
        userAgent: "Jest-Test",
      });

      expect(log).not.toBeNull();
      expect(log?.organization_id).toBe("org-123");
      expect(log?.action).toBe("project.created");
      expect(log?.details.name).toBe("Growth App");
      expect(log?.details.secretToken).toBe("[REDACTED]");
      expect(store.logs).toHaveLength(1);
      expect(store.outbox).toHaveLength(0);
    });

    it("supports system events with nullable actorUserId and system role", async () => {
      const store = new InMemoryAuditLogsStore();
      const service = new AuditLoggerService(store);

      const log = await service.log({
        organizationId: "org-123",
        actorUserId: null,
        actorRole: "system",
        action: "billing.subscription_changed",
        entityType: "subscription",
        entityId: "sub_xyz",
        details: { plan: "pro" },
      });

      expect(log).not.toBeNull();
      expect(log?.actor_user_id).toBeNull();
      expect(log?.actor_role).toBe("system");
      expect(log?.action).toBe("billing.subscription_changed");
    });

    it("does not throw or break when primary store fails; durably queues event to outbox", async () => {
      const store = new InMemoryAuditLogsStore();
      store.shouldFailPrimaryLog = true; // simulate primary DB failure
      const service = new AuditLoggerService(store);

      // Must not throw!
      const result = await service.log({
        organizationId: "org-123",
        actorUserId: "user-1",
        actorRole: "admin",
        action: "page.created",
        entityType: "monitored_page",
        entityId: "page-1",
        details: { url: "https://example.com" },
      });

      // Returns null non-blockingly
      expect(result).toBeNull();
      // Primary store received 0 records
      expect(store.logs).toHaveLength(0);
      // Outbox received exactly 1 pending record
      expect(store.outbox).toHaveLength(1);
      expect(store.outbox[0]?.status).toBe("pending");
      const payload = store.outbox[0]?.payload as any;
      expect(payload.action).toBe("page.created");
    });

    it("concurrency-safe drainOutbox recovers pending outbox events into primary store", async () => {
      const store = new InMemoryAuditLogsStore();
      store.shouldFailPrimaryLog = true;
      const service = new AuditLoggerService(store);

      // 1. Generate 3 failed events that enter the outbox
      for (let i = 1; i <= 3; i++) {
        await service.log({
          organizationId: "org-123",
          actorUserId: `user-${i}`,
          actorRole: "admin",
          action: "page.created",
          entityType: "monitored_page",
          entityId: `page-${i}`,
          details: { index: i },
        });
      }

      expect(store.logs).toHaveLength(0);
      expect(store.outbox).toHaveLength(3);

      // 2. Primary database recovers
      store.shouldFailPrimaryLog = false;

      // 3. Drain outbox
      const drainResult = await service.drainOutbox(10);
      expect(drainResult.processed).toBe(3);
      expect(drainResult.succeeded).toBe(3);
      expect(drainResult.failed).toBe(0);

      // 4. Primary store now has all 3 recovered events
      expect(store.logs).toHaveLength(3);
      // 5. Outbox has been drained
      expect(store.outbox).toHaveLength(0);
    });

    it("filters audit logs by action and date range in query", async () => {
      const store = new InMemoryAuditLogsStore();
      const service = new AuditLoggerService(store);

      // Insert older and newer logs with different actions
      await store.log({
        organizationId: "org-1",
        action: "project.created",
        entityType: "project",
        createdAt: "2026-09-01T00:00:00Z",
      });
      await store.log({
        organizationId: "org-1",
        action: "member.invited",
        entityType: "member",
        createdAt: "2026-09-05T00:00:00Z",
      });
      await store.log({
        organizationId: "org-1",
        action: "project.deleted",
        entityType: "project",
        createdAt: "2026-09-10T00:00:00Z",
      });
      // Foreign org log
      await store.log({
        organizationId: "org-2",
        action: "project.created",
        entityType: "project",
        createdAt: "2026-09-05T00:00:00Z",
      });

      // Query org-1 only
      const allOrg1 = await service.query("org-1", { limit: 50, offset: 0, format: "json" });
      expect(allOrg1.total).toBe(3);

      // Filter by action
      const projectOnly = await service.query("org-1", {
        action: "project.created",
        limit: 50,
        offset: 0,
        format: "json",
      });
      expect(projectOnly.total).toBe(1);
      expect(projectOnly.logs[0]?.action).toBe("project.created");

      // Filter by date range
      const dateFiltered = await service.query("org-1", {
        startDate: "2026-09-04T00:00:00Z",
        endDate: "2026-09-06T00:00:00Z",
        limit: 50,
        offset: 0,
        format: "json",
      });
      expect(dateFiltered.total).toBe(1);
      expect(dateFiltered.logs[0]?.action).toBe("member.invited");
    });
  });
});
