import request from "supertest";
import { describe, expect, it } from "vitest";
import {
  PERFORMANCE_PROVENANCE_LABEL,
  type MonitoredPage,
  type PagePerformanceResult,
  type Project,
  type Role,
} from "@pagepilot/contracts";
import { createApp } from "../src/http/app.js";
import type { PerformanceStore } from "../src/performance/performance-store.js";
import type { ProjectsStore } from "../src/projects/projects-store.js";
import type { AuditPersistenceStore } from "../src/audits/audit-store.js";

class InMemoryProjectsStore implements ProjectsStore {
  projects: Map<string, Project> = new Map();
  pages: Map<string, MonitoredPage> = new Map();

  async createProject(): Promise<any> {
    return null;
  }
  async listProjects(): Promise<any> {
    return [];
  }
  async getProjectById(orgId: string, projectId: string): Promise<Project | null> {
    const p = this.projects.get(projectId);
    if (!p || p.organizationId !== orgId) return null;
    return p;
  }
  async getProject(orgId: string, projectId: string): Promise<Project | null> {
    return this.getProjectById(orgId, projectId);
  }
  async updateProject(): Promise<any> {
    return null;
  }
  async deleteProject(): Promise<any> {
    return true;
  }
  async checkMonitoredPageDuplicate(): Promise<any> {
    return false;
  }
  async createMonitoredPage(): Promise<any> {
    return null;
  }
  async listMonitoredPages(): Promise<any> {
    return [];
  }
  async getMonitoredPageById(
    orgId: string,
    projectId: string,
    pageId: string
  ): Promise<MonitoredPage | null> {
    const page = this.pages.get(pageId);
    if (!page || page.projectId !== projectId || page.organizationId !== orgId) {
      return null;
    }
    return page;
  }
  async getMonitoredPage(
    orgId: string,
    projectId: string,
    pageId: string
  ): Promise<MonitoredPage | null> {
    return this.getMonitoredPageById(orgId, projectId, pageId);
  }
  async updateMonitoredPage(): Promise<any> {
    return null;
  }
  async deleteMonitoredPage(): Promise<any> {
    return true;
  }
}

class InMemoryPerformanceStore implements PerformanceStore {
  records: Map<string, PagePerformanceResult[]> = new Map();

  async getPerformanceMetrics(auditRunId: string): Promise<PagePerformanceResult[]> {
    return this.records.get(auditRunId) ?? [];
  }

  async getPerformanceForRun(params: {
    organizationId: string;
    projectId: string;
    pageId: string;
    auditRunId: string;
  }): Promise<{
    mobile: PagePerformanceResult | null;
    desktop: PagePerformanceResult | null;
  }> {
    const items = this.records.get(params.auditRunId) ?? [];
    const validItems = items.filter(
      (r) =>
        r.organizationId === params.organizationId &&
        r.projectId === params.projectId &&
        r.monitoredPageId === params.pageId
    );
    const mobile = validItems.find((r) => r.strategy === "mobile") ?? null;
    const desktop = validItems.find((r) => r.strategy === "desktop") ?? null;
    return { mobile, desktop };
  }

  async persistPerformanceMetrics(
    result: Omit<PagePerformanceResult, "id" | "createdAt" | "updatedAt">
  ): Promise<PagePerformanceResult> {
    const item: PagePerformanceResult = {
      id: "550e8400-e29b-41d4-a716-446655440050",
      ...result,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const list = this.records.get(result.auditRunId) ?? [];
    list.push(item);
    this.records.set(result.auditRunId, list);
    return item;
  }
}

class InMemoryAuditStore implements Partial<AuditPersistenceStore> {
  runs: Map<string, any> = new Map();

  async getAuditRun(runId: string): Promise<any> {
    return this.runs.get(runId) ?? null;
  }

  async getAuditReportByRunId(orgId: string, projectId: string, pageId: string, runId: string): Promise<any> {
    const run = this.runs.get(runId);
    if (!run || run.organizationId !== orgId || run.projectId !== projectId || run.monitoredPageId !== pageId) {
      return null;
    }
    return {
      id: "rep-1",
      auditRunId: runId,
      reportPayload: { source: { finalUrl: run.targetUrl } },
    };
  }
}

describe("Performance API Endpoints (Task 6.4)", () => {
  const orgId = "550e8400-e29b-41d4-a716-446655440000";
  const foreignOrgId = "550e8400-e29b-41d4-a716-446655440099";
  const projectId = "550e8400-e29b-41d4-a716-446655440001";
  const pageId = "550e8400-e29b-41d4-a716-446655440002";
  const runId = "550e8400-e29b-41d4-a716-446655440003";

  const sampleProject: Project = {
    id: projectId,
    organizationId: orgId,
    name: "Conversion Engine",
    domain: "example.com",
    timezone: "UTC",
    goals: "Maximize conversions",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const samplePage: MonitoredPage = {
    id: pageId,
    organizationId: orgId,
    projectId,
    canonicalUrl: "https://example.com",
    status: "active",
    cadence: "weekly",
    tags: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const sampleMobileResult: PagePerformanceResult = {
    id: "550e8400-e29b-41d4-a716-446655440010",
    organizationId: orgId,
    projectId,
    monitoredPageId: pageId,
    auditRunId: runId,
    strategy: "mobile",
    status: "completed",
    performanceScore: 84,
    labMetrics: {
      performanceScore: 84,
      lcp: { name: "lcp", label: "LCP", value: 2400, unit: "ms", rating: "good" },
      cls: { name: "cls", label: "CLS", value: 0.04, unit: "unitless", rating: "good" },
      fcp: { name: "fcp", label: "FCP", value: 1300, unit: "ms", rating: "good" },
      tbt: { name: "tbt", label: "TBT", value: 160, unit: "ms", rating: "good" },
      speedIndex: { name: "speedIndex", label: "Speed Index", value: 2900, unit: "ms", rating: "good" },
      ttfb: { name: "ttfb", label: "TTFB", value: 450, unit: "ms", rating: "good" },
    },
    fieldMetrics: {
      hasFieldData: true,
      collectionPeriod: "Previous 28 days",
      inp: { name: "inp", label: "INP", value: 140, unit: "ms", rating: "good" },
      lcp: { name: "lcp", label: "LCP", value: 2100, unit: "ms", rating: "good" },
      cls: { name: "cls", label: "CLS", value: 0.03, unit: "unitless", rating: "good" },
      fcp: { name: "fcp", label: "FCP", value: 1100, unit: "ms", rating: "good" },
    },
    opportunities: [
      {
        id: "unused-js",
        title: "Reduce unused JavaScript",
        description: "Defer scripts",
        estimatedSavingsMs: 300,
        estimatedSavingsBytes: 40000,
        score: 0.4,
      },
    ],
    provenance: PERFORMANCE_PROVENANCE_LABEL,
    provider: "google_pagespeed_insights",
    schemaVersion: "1.0.0",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const sampleDesktopResult: PagePerformanceResult = {
    ...sampleMobileResult,
    id: "550e8400-e29b-41d4-a716-446655440011",
    strategy: "desktop",
    performanceScore: 96,
  };

  function setupApp(userRole: Role = "member", activeOrgId: string = orgId) {
    const projectsStore = new InMemoryProjectsStore();
    projectsStore.projects.set(projectId, sampleProject);
    projectsStore.pages.set(pageId, samplePage);

    const auditStore = new InMemoryAuditStore();
    auditStore.runs.set(runId, {
      id: runId,
      organizationId: orgId,
      projectId,
      monitoredPageId: pageId,
      targetUrl: "https://example.com",
    });

    const performanceStore = new InMemoryPerformanceStore();
    performanceStore.records.set(runId, [sampleMobileResult, sampleDesktopResult]);

    const app = createApp({
      getProjectsStore: () => projectsStore,
      getAuditStore: () => auditStore as any,
      getPerformanceStore: () => performanceStore,
      verifyToken: async () => ({
        id: "user-123",
        email: "user@example.com",
      }),
      resolveWorkspace: async () => ({
        organization: {
          id: activeOrgId,
          name: "Test Org",
          slug: "test-org",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        role: userRole,
      } as any),
    });

    return { app, performanceStore, projectsStore, auditStore };
  }

  it("GET /api/projects/:projectId/pages/:pageId/audits/:auditRunId/performance returns 200 with metrics", async () => {
    const { app } = setupApp("member");

    const res = await request(app)
      .get(`/api/projects/${projectId}/pages/${pageId}/audits/${runId}/performance`)
      .set("Authorization", "Bearer valid-token");

    expect(res.status).toBe(200);
    expect(res.body.auditRunId).toBe(runId);
    expect(res.body.monitoredPageId).toBe(pageId);
    expect(res.body.provenance).toBe(PERFORMANCE_PROVENANCE_LABEL);

    // Mobile verification
    expect(res.body.mobile).not.toBeNull();
    expect(res.body.mobile.performanceScore).toBe(84);
    expect(res.body.mobile.labMetrics.lcp.value).toBe(2400);
    expect(res.body.mobile.fieldMetrics.inp.value).toBe(140);
    expect(res.body.mobile.opportunities).toHaveLength(1);

    // Desktop verification
    expect(res.body.desktop).not.toBeNull();
    expect(res.body.desktop.performanceScore).toBe(96);
  });

  it("allows viewer role to read performance metrics (read-only allowed)", async () => {
    const { app } = setupApp("viewer");

    const res = await request(app)
      .get(`/api/projects/${projectId}/pages/${pageId}/audits/${runId}/performance`)
      .set("Authorization", "Bearer valid-token");

    expect(res.status).toBe(200);
    expect(res.body.mobile.performanceScore).toBe(84);
  });

  it("returns 404 when no performance metrics exist for the run", async () => {
    const { app, performanceStore } = setupApp("member");
    performanceStore.records.clear();

    const res = await request(app)
      .get(`/api/projects/${projectId}/pages/${pageId}/audits/${runId}/performance`)
      .set("Authorization", "Bearer valid-token");

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
    expect(res.body.error.message).toContain("No performance metrics found");
  });

  it("returns safe 404 for cross-tenant requests", async () => {
    const { app } = setupApp("member", foreignOrgId);

    const res = await request(app)
      .get(`/api/projects/${projectId}/pages/${pageId}/audits/${runId}/performance`)
      .set("Authorization", "Bearer valid-token");

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("returns safe 404 for invalid UUID parameters", async () => {
    const { app } = setupApp("member");

    const res = await request(app)
      .get(`/api/projects/${projectId}/pages/${pageId}/audits/not-a-uuid/performance`)
      .set("Authorization", "Bearer valid-token");

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("returns 401 when no auth token is provided", async () => {
    const { app } = setupApp("member");

    const res = await request(app).get(
      `/api/projects/${projectId}/pages/${pageId}/audits/${runId}/performance`
    );

    expect(res.status).toBe(401);
  });

  it("verifies no direct write routes exist on the performance API endpoint", async () => {
    const { app } = setupApp("admin");

    const postRes = await request(app)
      .post(`/api/projects/${projectId}/pages/${pageId}/audits/${runId}/performance`)
      .set("Authorization", "Bearer valid-token")
      .send({ performanceScore: 100 });
    expect(postRes.status).toBe(404);

    const putRes = await request(app)
      .put(`/api/projects/${projectId}/pages/${pageId}/audits/${runId}/performance`)
      .set("Authorization", "Bearer valid-token")
      .send({ performanceScore: 100 });
    expect(putRes.status).toBe(404);

    const deleteRes = await request(app)
      .delete(`/api/projects/${projectId}/pages/${pageId}/audits/${runId}/performance`)
      .set("Authorization", "Bearer valid-token");
    expect(deleteRes.status).toBe(404);
  });
});

