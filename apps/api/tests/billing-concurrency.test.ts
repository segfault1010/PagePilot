import request from "supertest";
import { describe, expect, it } from "vitest";
import type {
  AuditHistoryItem,
  AuditReport,
  AuditRun,
  CreateMonitoredPageInput,
  CreateProjectInput,
  MonitoredPage,
  Project,
  Role,
} from "@pagepilot/contracts";
import { createApp } from "../src/http/app.js";
import {
  DuplicateResourceError,
  PlanQuotaExceededError,
  type ProjectsStore,
} from "../src/projects/projects-store.js";
import type {
  AuditPersistenceStore,
  PersistedAuditReport,
} from "../src/audits/audit-store.js";

/**
 * Atomic in-memory store simulating PostgreSQL FOR UPDATE row-level locking
 * for monitored pages and monthly audit runs.
 */
class AtomicInMemoryBillingStore implements ProjectsStore, AuditPersistenceStore {
  projects: Map<string, Project> = new Map();
  pages: Map<string, MonitoredPage> = new Map();
  runs: Map<string, AuditRun> = new Map();
  reports: Map<string, AuditReport> = new Map();

  // Organization quotas
  pageQuota: number;
  auditQuota: number;
  auditCount: number = 0;

  // Lock simulation for atomic transactions
  private pageLock: Promise<void> = Promise.resolve();
  private auditLock: Promise<void> = Promise.resolve();

  constructor(options: { pageQuota: number; auditQuota: number; initialAuditCount?: number }) {
    this.pageQuota = options.pageQuota;
    this.auditQuota = options.auditQuota;
    this.auditCount = options.initialAuditCount ?? 0;
  }

  // --- ProjectsStore ---
  async createProject(orgId: string, userId: string, data: CreateProjectInput): Promise<Project> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const project: Project = {
      id,
      organizationId: orgId,
      name: data.name,
      domain: data.domain ?? null,
      timezone: data.timezone ?? "UTC",
      goals: data.goals ?? null,
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
    };
    this.projects.set(id, project);
    return project;
  }

  async listProjects(orgId: string): Promise<Project[]> {
    return Array.from(this.projects.values()).filter((p) => p.organizationId === orgId);
  }

  async getProjectById(orgId: string, projectId: string): Promise<Project | null> {
    const p = this.projects.get(projectId);
    return p && p.organizationId === orgId ? p : null;
  }

  async updateProject(): Promise<Project | null> {
    return null;
  }

  async deleteProject(): Promise<boolean> {
    return true;
  }

  async checkMonitoredPageDuplicate(projectId: string, canonicalUrl: string): Promise<boolean> {
    return Array.from(this.pages.values()).some(
      (p) => p.projectId === projectId && p.canonicalUrl === canonicalUrl,
    );
  }

  /**
   * Atomic monitored page creation with simulated FOR UPDATE organization lock
   */
  async createMonitoredPage(
    orgId: string,
    projectId: string,
    userId: string,
    data: CreateMonitoredPageInput,
  ): Promise<MonitoredPage> {
    let releaseLock: () => void;
    const nextLock = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const previousLock = this.pageLock;
    this.pageLock = nextLock;

    await previousLock;
    try {
      const activePagesCount = Array.from(this.pages.values()).filter(
        (p) => p.organizationId === orgId && p.status === "active",
      ).length;

      if (activePagesCount >= this.pageQuota) {
        throw new PlanQuotaExceededError(
          `Plan page limit of ${this.pageQuota} exceeded.`,
          "PLAN_PAGE_LIMIT_EXCEEDED",
        );
      }

      if (await this.checkMonitoredPageDuplicate(projectId, data.canonicalUrl)) {
        throw new DuplicateResourceError("Duplicate page URL.");
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const page: MonitoredPage = {
        id,
        projectId,
        organizationId: orgId,
        canonicalUrl: data.canonicalUrl,
        cadence: data.cadence ?? "weekly",
        status: data.status ?? "active",
        ownerId: userId,
        tags: data.tags ?? [],
        latestAuditRunId: null,
        latestSuccessfulAuditRunId: null,
        createdAt: now,
        updatedAt: now,
      };
      this.pages.set(id, page);
      return page;
    } finally {
      releaseLock!();
    }
  }

  async listMonitoredPages(orgId: string, projectId: string): Promise<MonitoredPage[]> {
    return Array.from(this.pages.values()).filter(
      (p) => p.organizationId === orgId && p.projectId === projectId,
    );
  }

  async getMonitoredPageById(orgId: string, projectId: string, pageId: string): Promise<MonitoredPage | null> {
    const p = this.pages.get(pageId);
    return p && p.organizationId === orgId && p.projectId === projectId ? p : null;
  }

  async updateMonitoredPage(): Promise<MonitoredPage | null> {
    return null;
  }

  async deleteMonitoredPage(): Promise<boolean> {
    return true;
  }

  // --- AuditPersistenceStore ---
  async findRunByIdempotencyKey(orgId: string, pageId: string, key: string): Promise<AuditRun | null> {
    return (
      Array.from(this.runs.values()).find(
        (r) => r.organizationId === orgId && r.monitoredPageId === pageId && r.idempotencyKey === key,
      ) ?? null
    );
  }

  /**
   * Atomic audit run creation with monthly quota reservation
   */
  async createAuditRun(
    orgId: string,
    projectId: string,
    pageId: string,
    userId: string,
    targetUrl: string,
    idempotencyKey?: string,
  ): Promise<{ run: AuditRun; isExisting: boolean }> {
    let releaseLock: () => void;
    const nextLock = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const previousLock = this.auditLock;
    this.auditLock = nextLock;

    await previousLock;
    try {
      if (idempotencyKey) {
        const existing = await this.findRunByIdempotencyKey(orgId, pageId, idempotencyKey);
        if (existing) {
          return { run: existing, isExisting: true };
        }
      }

      if (this.auditCount >= this.auditQuota) {
        throw new PlanQuotaExceededError(
          `Monthly audit quota of ${this.auditQuota} exceeded.`,
          "PLAN_AUDIT_QUOTA_EXCEEDED",
        );
      }

      // Consume quota atomically
      this.auditCount += 1;

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const run: AuditRun = {
        id,
        monitoredPageId: pageId,
        projectId,
        organizationId: orgId,
        invocationType: "manual",
        status: "running",
        targetUrl,
        triggeredByUserId: userId,
        idempotencyKey: idempotencyKey ?? null,
        startedAt: now,
        completedAt: null,
        modelVersion: "gemini-3.6-flash",
        checkVersion: "1.0.0",
        promptVersion: "1.0.0",
        scoringVersion: "1.0.0",
        errorCode: null,
        errorMessage: null,
        retryCount: 0,
        maxRetries: 3,
        createdAt: now,
        updatedAt: now,
      };
      this.runs.set(id, run);
      return { run, isExisting: false };
    } finally {
      releaseLock!();
    }
  }

  async persistCompletedAudit(
    orgId: string,
    projectId: string,
    pageId: string,
    runId: string,
    report: any,
  ): Promise<{ auditReportId: string }> {
    const run = this.runs.get(runId)!;
    run.status = "completed";
    run.completedAt = new Date().toISOString();

    const auditReport: AuditReport = {
      id: crypto.randomUUID(),
      auditRunId: runId,
      monitoredPageId: pageId,
      projectId,
      organizationId: orgId,
      reportPayload: report,
      overallScore: report.overallScore,
      scoreConfidence: report.scoreConfidence,
      summary: report.summary,
      schemaVersion: "1.0.0",
      modelIdentifier: "gemini-3.6-flash",
      checkVersion: "1.0.0",
      scoringVersion: "1.0.0",
      createdAt: new Date().toISOString(),
    };
    this.reports.set(auditReport.id, auditReport);

    return { auditReportId: auditReport.id };
  }

  async recordRunFailure(_orgId: string, _projectId: string, _pageId: string, runId: string, error: any): Promise<void> {
    const run = this.runs.get(runId);
    if (run) {
      run.status = "failed";
      run.errorCode = error.code;
      run.errorMessage = error.message;
      run.completedAt = new Date().toISOString();
    }
  }

  async getLatestAuditReport(): Promise<PersistedAuditReport | null> {
    return null;
  }

  async getLatestSuccessfulAudit(): Promise<PersistedAuditReport | null> {
    return null;
  }

  async getPreviousSuccessfulAudit(): Promise<PersistedAuditReport | null> {
    return null;
  }

  async getAuditReportByRunId(
    _orgId: string,
    _projectId: string,
    _pageId: string,
    runId: string,
  ): Promise<PersistedAuditReport | null> {
    const run = this.runs.get(runId);
    if (!run) return null;
    const report = Array.from(this.reports.values()).find((r) => r.auditRunId === runId);
    if (!report) return null;
    return {
      auditRun: run,
      report,
      scoreSnapshots: [],
      findings: [],
      recommendations: [],
    };
  }

  async listAuditHistory(
    _orgId: string,
    _projectId: string,
    _pageId: string,
    _limit: number = 20,
    _offset: number = 0,
  ): Promise<{ audits: AuditHistoryItem[]; total: number }> {
    return { audits: [], total: 0 };
  }
}

describe("Commercial Plan Limit Enforcement & Concurrency", () => {
  const testOrgId = "11111111-1111-4111-8111-111111111111";
  const testUserId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

  function createTestServer(store: AtomicInMemoryBillingStore, analyzeMock?: any) {
    return createApp({
      verifyToken: async (token: string) => {
        if (token === "valid-token") {
          return {
            id: testUserId,
            email: "owner@test.com",
            app_metadata: {},
            user_metadata: {},
            aud: "authenticated",
            created_at: new Date().toISOString(),
          };
        }
        return null;
      },
      resolveWorkspace: async () => ({
        user: { id: testUserId, email: "owner@test.com" },
        profile: {
          id: testUserId,
          email: "owner@test.com",
          fullName: "Owner User",
          avatarUrl: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        organization: {
          id: testOrgId,
          name: "Test Org",
          slug: "test-org",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        membership: {
          id: crypto.randomUUID(),
          organizationId: testOrgId,
          userId: testUserId,
          role: "owner" as Role,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        role: "owner" as Role,
      }),
      getProjectsStore: () => store,
      getAuditStore: () => store,
      analyzeUrl: analyzeMock ?? (async () => ({
        ok: true,
        report: {
          source: { requestedUrl: "https://test.com", finalUrl: "https://test.com", analyzedAt: new Date().toISOString(), title: "Test" },
          overallScore: 90,
          scoreConfidence: "blended" as const,
          summary: "Great page",
          categories: [],
        },
      })),
    });
  }

  describe("Monitored-Page Quota Concurrency", () => {
    it("strictly allows only 1 monitored page on Free tier when 10 requests fire concurrently", async () => {
      const store = new AtomicInMemoryBillingStore({ pageQuota: 1, auditQuota: 10 });
      await store.createProject(testOrgId, testUserId, { name: "Project 1" });
      const projects = await store.listProjects(testOrgId);
      const projId = projects[0]!.id;

      const app = createTestServer(store);

      // Fire 10 concurrent requests to create monitored pages with distinct URLs
      const requests = Array.from({ length: 10 }, (_, i) =>
        request(app)
          .post(`/api/projects/${projId}/pages`)
          .set("Authorization", "Bearer valid-token")
          .send({
            canonicalUrl: `https://test.com/landing-page-${i}`,
            cadence: "weekly",
          }),
      );

      const responses = await Promise.all(requests);

      const successful = responses.filter((r) => r.status === 201);
      const quotaExceeded = responses.filter((r) => r.status === 402);

      // Exactly 1 must succeed, 9 must be 402 PAYMENT_REQUIRED
      expect(successful.length).toBe(1);
      expect(quotaExceeded.length).toBe(9);

      // Verify 402 response structure
      expect(quotaExceeded[0]!.body.error).toMatchObject({
        code: "PAYMENT_REQUIRED",
      });

      // Verify the store contains exactly 1 monitored page
      expect(store.pages.size).toBe(1);
    });

    it("strictly allows exactly 3 monitored pages when quota is 3 and 10 requests fire concurrently", async () => {
      const store = new AtomicInMemoryBillingStore({ pageQuota: 3, auditQuota: 100 });
      await store.createProject(testOrgId, testUserId, { name: "Project 2" });
      const projects = await store.listProjects(testOrgId);
      const projId = projects[0]!.id;

      const app = createTestServer(store);

      const requests = Array.from({ length: 10 }, (_, i) =>
        request(app)
          .post(`/api/projects/${projId}/pages`)
          .set("Authorization", "Bearer valid-token")
          .send({
            canonicalUrl: `https://acme.org/page-${i}`,
            cadence: "weekly",
          }),
      );

      const responses = await Promise.all(requests);

      const successful = responses.filter((r) => r.status === 201);
      const quotaExceeded = responses.filter((r) => r.status === 402);

      expect(successful.length).toBe(3);
      expect(quotaExceeded.length).toBe(7);
      expect(store.pages.size).toBe(3);
    });
  });

  describe("Monthly Audit Quota Concurrency", () => {
    it("strictly allows only 1 audit when remaining quota is 1 and 10 requests fire concurrently", async () => {
      // Free plan quota = 10 audits. Already used 9 -> exactly 1 audit remaining.
      const store = new AtomicInMemoryBillingStore({ pageQuota: 5, auditQuota: 10, initialAuditCount: 9 });
      await store.createProject(testOrgId, testUserId, { name: "Project 3" });
      const projects = await store.listProjects(testOrgId);
      const projId = projects[0]!.id;

      const page = await store.createMonitoredPage(testOrgId, projId, testUserId, {
        canonicalUrl: "https://test.com/page-to-audit",
      });

      const app = createTestServer(store);

      // Fire 10 concurrent manual audit trigger requests (each with distinct idempotencyKey)
      const requests = Array.from({ length: 10 }, (_, i) =>
        request(app)
          .post(`/api/projects/${projId}/pages/${page.id}/audits`)
          .set("Authorization", "Bearer valid-token")
          .send({
            idempotencyKey: `audit-req-${i}-${Date.now()}`,
          }),
      );

      const responses = await Promise.all(requests);

      const successful = responses.filter((r) => r.status === 201);
      const quotaExceeded = responses.filter((r) => r.status === 402);

      expect(successful.length).toBe(1);
      expect(quotaExceeded.length).toBe(9);

      expect(quotaExceeded[0]!.body.error).toMatchObject({
        code: "PAYMENT_REQUIRED",
      });

      // Exactly 10 audits consumed now
      expect(store.auditCount).toBe(10);
    });

    it("does not consume additional quota on idempotent replay of existing audit run", async () => {
      const store = new AtomicInMemoryBillingStore({ pageQuota: 5, auditQuota: 10, initialAuditCount: 5 });
      await store.createProject(testOrgId, testUserId, { name: "Project 4" });
      const projects = await store.listProjects(testOrgId);
      const projId = projects[0]!.id;

      const page = await store.createMonitoredPage(testOrgId, projId, testUserId, {
        canonicalUrl: "https://test.com/page-idempotent",
      });

      const app = createTestServer(store);
      const sharedKey = "fixed-idempotency-key-12345";

      // First run: consumes 1 quota
      const firstRes = await request(app)
        .post(`/api/projects/${projId}/pages/${page.id}/audits`)
        .set("Authorization", "Bearer valid-token")
        .send({ idempotencyKey: sharedKey });

      expect(firstRes.status).toBe(201);
      expect(firstRes.body.isIdempotentReplay).toBe(false);
      expect(store.auditCount).toBe(6);

      // Second run: replaying the same idempotencyKey
      const replayRes = await request(app)
        .post(`/api/projects/${projId}/pages/${page.id}/audits`)
        .set("Authorization", "Bearer valid-token")
        .send({ idempotencyKey: sharedKey });

      expect(replayRes.status).toBe(200);
      expect(replayRes.body.isIdempotentReplay).toBe(true);
      // Quota MUST remain 6 (zero extra quota consumed)
      expect(store.auditCount).toBe(6);
    });

    it("retains quota reservation even if downstream analysis engine fails", async () => {
      const store = new AtomicInMemoryBillingStore({ pageQuota: 5, auditQuota: 10, initialAuditCount: 2 });
      await store.createProject(testOrgId, testUserId, { name: "Project 5" });
      const projects = await store.listProjects(testOrgId);
      const projId = projects[0]!.id;

      const page = await store.createMonitoredPage(testOrgId, projId, testUserId, {
        canonicalUrl: "https://test.com/fail-downstream",
      });

      // Analyze function fails with upstream 502 error
      const failingAnalyze = async () => ({
        ok: false as const,
        status: 502,
        code: "UPSTREAM_FAILURE",
        message: "Target site timed out",
        retryable: true,
      });

      const app = createTestServer(store, failingAnalyze);

      const res = await request(app)
        .post(`/api/projects/${projId}/pages/${page.id}/audits`)
        .set("Authorization", "Bearer valid-token")
        .send({ idempotencyKey: "failing-audit-key-1" });

      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe("UPSTREAM_FAILURE");

      // Requirement: Count an audit when a new audit_run is accepted/created.
      // Failed/partial downstream analysis still counts once accepted.
      expect(store.auditCount).toBe(3);
    });
  });
});
