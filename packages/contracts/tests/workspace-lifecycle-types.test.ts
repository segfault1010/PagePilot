import { describe, expect, it } from "vitest";
import {
  WORKSPACE_EXPORT_SCHEMA_VERSION,
  WORKSPACE_DELETION_STATES,
  workspaceExportMetadataSchema,
  deleteWorkspaceRequestSchema,
  deleteWorkspaceResponseSchema,
  workspaceDeletionJobSchema,
  workspaceExportPayloadSchema,
  reportShareLinkExportSchema,
  integrationConnectionExportSchema,
} from "../src/workspace-lifecycle-types.js";

describe("Workspace Lifecycle Contracts", () => {
  it("defines constant version '1.0.0' and valid deletion states", () => {
    expect(WORKSPACE_EXPORT_SCHEMA_VERSION).toBe("1.0.0");
    expect(WORKSPACE_DELETION_STATES).toEqual([
      "pending",
      "canceling_billing",
      "purging_database",
      "cleaning_storage",
      "completed",
      "failed",
    ]);
  });

  describe("workspaceExportMetadataSchema", () => {
    it("validates a valid metadata payload", () => {
      const valid = {
        version: "1.0.0",
        exportedAt: "2026-09-13T12:00:00.000Z",
        organizationId: "11111111-1111-4111-8111-111111111111",
        organizationName: "Acme Corp",
        organizationSlug: "acme-corp",
        exporterUserId: "22222222-2222-4222-8222-222222222222",
        resourceCounts: {
          projects: 2,
          monitoredPages: 5,
          auditReports: 10,
        },
      };

      const parsed = workspaceExportMetadataSchema.parse(valid);
      expect(parsed.version).toBe("1.0.0");
      expect(parsed.notice).toContain("Binary screenshot image files are not bundled");
    });

    it("rejects invalid versions or non-uuid ids", () => {
      expect(() =>
        workspaceExportMetadataSchema.parse({
          version: "2.0.0",
          exportedAt: "2026-09-13T12:00:00.000Z",
          organizationId: "not-a-uuid",
          organizationName: "Acme",
          organizationSlug: "acme",
          exporterUserId: "not-a-uuid",
          resourceCounts: {},
        })
      ).toThrow();
    });
  });

  describe("deleteWorkspaceRequestSchema", () => {
    it("accepts matching confirmationText 'DELETE WORKSPACE'", () => {
      const valid = {
        confirmSlug: "my-workspace",
        confirmationText: "DELETE WORKSPACE",
      };
      const parsed = deleteWorkspaceRequestSchema.parse(valid);
      expect(parsed.confirmSlug).toBe("my-workspace");
      expect(parsed.confirmationText).toBe("DELETE WORKSPACE");
    });

    it("rejects mismatched or lower-cased confirmationText", () => {
      expect(() =>
        deleteWorkspaceRequestSchema.parse({
          confirmSlug: "my-workspace",
          confirmationText: "delete workspace",
        })
      ).toThrow();

      expect(() =>
        deleteWorkspaceRequestSchema.parse({
          confirmSlug: "my-workspace",
          confirmationText: "DELETE",
        })
      ).toThrow();
    });

    it("rejects empty confirmSlug", () => {
      expect(() =>
        deleteWorkspaceRequestSchema.parse({
          confirmSlug: "",
          confirmationText: "DELETE WORKSPACE",
        })
      ).toThrow();
    });

    it("validates deleteWorkspaceResponseSchema", () => {
      const res = {
        success: true,
        status: "pending",
        jobId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        message: "Workspace deletion scheduled and processing.",
      };
      const parsed = deleteWorkspaceResponseSchema.parse(res);
      expect(parsed.success).toBe(true);
      expect(parsed.status).toBe("pending");
    });
  });

  describe("workspaceDeletionJobSchema with lease fencing", () => {
    it("validates a valid deletion job record with lease_token", () => {
      const job = {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        organizationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        organizationSlug: "test-org",
        actorUserId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        stripeSubscriptionId: "sub_123456",
        stripeCustomerId: "cus_123456",
        state: "canceling_billing",
        leaseToken: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        leaseExpiresAt: "2026-09-13T12:01:00.000Z",
        attempts: 1,
        lastError: null,
        storageObjectsDeleted: 0,
        createdAt: "2026-09-13T12:00:00.000Z",
        updatedAt: "2026-09-13T12:00:00.000Z",
      };

      const parsed = workspaceDeletionJobSchema.parse(job);
      expect(parsed.state).toBe("canceling_billing");
      expect(parsed.leaseToken).toBe("dddddddd-dddd-4ddd-8ddd-dddddddddddd");
    });
  });

  describe("Secret Exclusion in Export Schemas", () => {
    it("reportShareLinkExportSchema does not require or allow token_hash", () => {
      const shareLink = {
        id: "11111111-1111-4111-8111-111111111111",
        organizationId: "22222222-2222-4222-8222-222222222222",
        projectId: "33333333-3333-4333-8333-333333333333",
        monitoredPageId: "44444444-4444-4444-8444-444444444444",
        auditRunId: "55555555-5555-4555-8555-555555555555",
        auditReportId: "66666666-6666-4666-8666-666666666666",
        expiresAt: "2026-10-13T12:00:00.000Z",
        revokedAt: null,
        lastAccessedAt: "2026-09-13T13:00:00.000Z",
        accessCount: 5,
        createdAt: "2026-09-13T12:00:00.000Z",
      };

      const parsed = reportShareLinkExportSchema.parse(shareLink);
      expect((parsed as any).token_hash).toBeUndefined();
    });

    it("integrationConnectionExportSchema excludes encrypted_credentials", () => {
      const integration = {
        id: "11111111-1111-4111-8111-111111111111",
        organizationId: "22222222-2222-4222-8222-222222222222",
        projectId: null,
        provider: "slack",
        name: "Alerts Channel",
        status: "active",
        events: ["score.changed", "finding.detected"],
        maskedTargetUrl: "https://hooks.slack.com/services/T01***/*****/********",
        createdAt: "2026-09-13T12:00:00.000Z",
        updatedAt: "2026-09-13T12:00:00.000Z",
      };

      const parsed = integrationConnectionExportSchema.parse(integration);
      expect((parsed as any).encrypted_credentials).toBeUndefined();
      expect(parsed.maskedTargetUrl).toBe("https://hooks.slack.com/services/T01***/*****/********");
    });
  });

  describe("workspaceExportPayloadSchema top-level aggregate", () => {
    it("validates a complete 26-table export aggregate", () => {
      const fullPayload = {
        exportMetadata: {
          version: "1.0.0",
          exportedAt: "2026-09-13T12:00:00.000Z",
          organizationId: "11111111-1111-4111-8111-111111111111",
          organizationName: "Acme Corp",
          organizationSlug: "acme-corp",
          exporterUserId: "22222222-2222-4222-8222-222222222222",
          resourceCounts: {},
        },
        organization: {
          id: "11111111-1111-4111-8111-111111111111",
          name: "Acme Corp",
          slug: "acme-corp",
          createdAt: "2026-08-27T12:00:00.000Z",
          updatedAt: "2026-08-27T12:00:00.000Z",
        },
        members: [],
        projects: [],
        monitoredPages: [],
        auditRuns: [],
        auditReports: [],
        scoreSnapshots: [],
        findings: [],
        recommendations: [],
        alerts: [],
        alertDeliveries: [],
        workItems: [],
        workItemActivities: [],
        reportShareLinks: [],
        integrations: [],
        analyticsSnapshots: [],
        screenshots: [],
        visualAnalysisReviews: [],
        visualDiffResults: [],
        performanceMetrics: [],
        accessibilityEvaluations: [],
        accessibilityEvidence: [],
        subscriptions: [],
        usageRecords: [],
        auditLogs: [],
        apiKeys: [],
      };

      const parsed = workspaceExportPayloadSchema.parse(fullPayload);
      expect(parsed.exportMetadata.version).toBe("1.0.0");
      expect(parsed.organization.name).toBe("Acme Corp");
      expect(parsed.projects).toEqual([]);
      expect(parsed.apiKeys).toEqual([]);
    });
  });
});
