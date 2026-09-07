import request from "supertest";
import { describe, expect, it } from "vitest";
import {
  ACCESSIBILITY_PROVENANCE_LABEL,
  type MonitoredPage,
  type PageAccessibilityResult,
  type Project,
  type Role,
} from "@pagepilot/contracts";
import { createApp } from "../src/http/app.js";
import type { AccessibilityStore } from "../src/accessibility/accessibility-store.js";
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

class InMemoryAccessibilityStore implements AccessibilityStore {
  records: Map<string, PageAccessibilityResult[]> = new Map();

  async getAccessibilityResults(auditRunId: string): Promise<PageAccessibilityResult[]> {
    return this.records.get(auditRunId) ?? [];
  }

  async getAccessibilityForRun(params: {
    organizationId: string;
    projectId: string;
    pageId: string;
    auditRunId: string;
  }): Promise<{
    mobile: PageAccessibilityResult | null;
    desktop: PageAccessibilityResult | null;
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

  async persistAccessibilityResult(
    result: Omit<PageAccessibilityResult, "id" | "createdAt" | "updatedAt">
  ): Promise<PageAccessibilityResult> {
    const item: PageAccessibilityResult = {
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

describe("Accessibility API Endpoints (Task 6.5)", () => {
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

  const sampleMobileResult: PageAccessibilityResult = {
    id: "550e8400-e29b-41d4-a716-446655440010",
    organizationId: orgId,
    projectId,
    monitoredPageId: pageId,
    auditRunId: runId,
    strategy: "mobile",
    status: "completed",
    violationsCount: 2,
    passesCount: 15,
    incompleteCount: 0,
    impactSummary: {
      critical: 1,
      serious: 1,
      moderate: 0,
      minor: 0,
      unknown: 0,
      total: 2,
    },
    violations: [
      {
        ruleId: "color-contrast",
        impact: "serious",
        description: "Ensures the contrast between foreground and background colors meets WCAG 2 AA contrast ratio thresholds",
        help: "Elements must have sufficient color contrast",
        helpUrl: "https://dequeuniversity.com/rules/axe/4.10/color-contrast",
        nodesCount: 1,
        nodes: [
          {
            target: ["button.submit"],
            html: "<button class=\"submit\">Submit</button>",
            failureSummary: "Fix color contrast",
          },
        ],
        tags: ["wcag2aa"],
      },
      {
        ruleId: "image-alt",
        impact: "critical",
        description: "Ensures <img> elements have alternate text",
        help: "Images must have alternate text",
        helpUrl: "https://dequeuniversity.com/rules/axe/4.10/image-alt",
        nodesCount: 1,
        nodes: [
          {
            target: ["img.hero"],
            html: "<img class=\"hero\" src=\"hero.png\" />",
            failureSummary: "Fix img alt",
          },
        ],
        tags: ["wcag2a"],
      },
    ],
    provenance: ACCESSIBILITY_PROVENANCE_LABEL,
    provider: "axe-core",
    schemaVersion: "1.0.0",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const sampleDesktopResult: PageAccessibilityResult = {
    ...sampleMobileResult,
    id: "550e8400-e29b-41d4-a716-446655440011",
    strategy: "desktop",
    violationsCount: 1,
    impactSummary: {
      critical: 1,
      serious: 0,
      moderate: 0,
      minor: 0,
      unknown: 0,
      total: 1,
    },
    violations: [sampleMobileResult.violations[1]],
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

    const accessibilityStore = new InMemoryAccessibilityStore();
    accessibilityStore.records.set(runId, [sampleMobileResult, sampleDesktopResult]);

    const app = createApp({
      getProjectsStore: () => projectsStore,
      getAuditStore: () => auditStore as any,
      getAccessibilityStore: () => accessibilityStore,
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

    return { app, accessibilityStore, projectsStore, auditStore };
  }

  it("GET /api/projects/:projectId/pages/:pageId/audits/:auditRunId/accessibility returns 200 with evaluations and violations", async () => {
    const { app } = setupApp("member");

    const res = await request(app)
      .get(`/api/projects/${projectId}/pages/${pageId}/audits/${runId}/accessibility`)
      .set("Authorization", "Bearer valid-token");

    expect(res.status).toBe(200);
    expect(res.body.auditRunId).toBe(runId);
    expect(res.body.monitoredPageId).toBe(pageId);
    expect(res.body.provenance).toBe(ACCESSIBILITY_PROVENANCE_LABEL);

    // Mobile verification
    expect(res.body.mobile).not.toBeNull();
    expect(res.body.mobile.violationsCount).toBe(2);
    expect(res.body.mobile.impactSummary.critical).toBe(1);
    expect(res.body.mobile.impactSummary.serious).toBe(1);
    expect(res.body.mobile.violations).toHaveLength(2);
    expect(res.body.mobile.violations[0].ruleId).toBe("color-contrast");
    expect(res.body.mobile.violations[0].nodes[0].target).toEqual(["button.submit"]);

    // Desktop verification
    expect(res.body.desktop).not.toBeNull();
    expect(res.body.desktop.violationsCount).toBe(1);
    expect(res.body.desktop.impactSummary.critical).toBe(1);
    expect(res.body.desktop.violations[0].ruleId).toBe("image-alt");
  });

  it("allows viewer role to read accessibility evaluations (read-only allowed)", async () => {
    const { app } = setupApp("viewer");

    const res = await request(app)
      .get(`/api/projects/${projectId}/pages/${pageId}/audits/${runId}/accessibility`)
      .set("Authorization", "Bearer valid-token");

    expect(res.status).toBe(200);
    expect(res.body.mobile.violationsCount).toBe(2);
  });

  it("returns 404 when no accessibility evaluation exists for the run", async () => {
    const { app, accessibilityStore } = setupApp("member");
    accessibilityStore.records.clear();

    const res = await request(app)
      .get(`/api/projects/${projectId}/pages/${pageId}/audits/${runId}/accessibility`)
      .set("Authorization", "Bearer valid-token");

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
    expect(res.body.error.message).toContain("No accessibility evaluation found");
  });

  it("returns safe 404 for cross-tenant requests", async () => {
    const { app } = setupApp("member", foreignOrgId);

    const res = await request(app)
      .get(`/api/projects/${projectId}/pages/${pageId}/audits/${runId}/accessibility`)
      .set("Authorization", "Bearer valid-token");

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("returns safe 404 for invalid UUID parameters", async () => {
    const { app } = setupApp("member");

    const res = await request(app)
      .get(`/api/projects/${projectId}/pages/${pageId}/audits/not-a-uuid/accessibility`)
      .set("Authorization", "Bearer valid-token");

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("returns 401 when no auth token is provided", async () => {
    const { app } = setupApp("member");

    const res = await request(app).get(
      `/api/projects/${projectId}/pages/${pageId}/audits/${runId}/accessibility`
    );

    expect(res.status).toBe(401);
  });

  it("verifies no direct write routes exist on the accessibility API endpoint", async () => {
    const { app } = setupApp("admin");

    const postRes = await request(app)
      .post(`/api/projects/${projectId}/pages/${pageId}/audits/${runId}/accessibility`)
      .set("Authorization", "Bearer valid-token")
      .send({ violationsCount: 0 });
    expect(postRes.status).toBe(404);

    const putRes = await request(app)
      .put(`/api/projects/${projectId}/pages/${pageId}/audits/${runId}/accessibility`)
      .set("Authorization", "Bearer valid-token")
      .send({ violationsCount: 0 });
    expect(putRes.status).toBe(404);

    const deleteRes = await request(app)
      .delete(`/api/projects/${projectId}/pages/${pageId}/audits/${runId}/accessibility`)
      .set("Authorization", "Bearer valid-token");
    expect(deleteRes.status).toBe(404);
  });
});
