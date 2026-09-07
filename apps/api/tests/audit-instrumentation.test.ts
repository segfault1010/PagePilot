import request from "supertest";
import { describe, expect, it } from "vitest";
import type {
  CreateMonitoredPageInput,
  CreateProjectInput,
  MonitoredPage,
  Project,
  Role,
  UpdateMonitoredPageInput,
  UpdateProjectInput,
} from "@pagepilot/contracts";
import { createApp } from "../src/http/app.js";
import { InMemoryAuditLogsStore } from "../src/audit-logs/audit-logs-store.js";
import { AuditLoggerService } from "../src/audit-logs/audit-logger-service.js";
import type { ProjectsStore } from "../src/projects/projects-store.js";

class InMemoryProjectsStore implements ProjectsStore {
  projects: Map<string, Project> = new Map();
  pages: Map<string, MonitoredPage> = new Map();
  private counter = 0;

  private nextTimestamp(): string {
    this.counter += 1;
    return new Date(Date.now() + this.counter * 1000).toISOString();
  }

  async createProject(
    orgId: string,
    userId: string,
    data: CreateProjectInput,
  ): Promise<Project> {
    const id = crypto.randomUUID();
    const now = this.nextTimestamp();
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
    return Array.from(this.projects.values())
      .filter((p) => p.organizationId === orgId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getProjectById(orgId: string, projectId: string): Promise<Project | null> {
    const project = this.projects.get(projectId);
    if (!project || project.organizationId !== orgId) return null;
    return project;
  }

  async updateProject(
    orgId: string,
    projectId: string,
    data: UpdateProjectInput,
  ): Promise<Project | null> {
    const project = await this.getProjectById(orgId, projectId);
    if (!project) return null;

    const updated: Project = {
      ...project,
      name: data.name ?? project.name,
      domain: data.domain !== undefined ? data.domain : project.domain,
      timezone: data.timezone ?? project.timezone,
      goals: data.goals !== undefined ? data.goals : project.goals,
      updatedAt: new Date().toISOString(),
    };
    this.projects.set(projectId, updated);
    return updated;
  }

  async deleteProject(orgId: string, projectId: string): Promise<boolean> {
    const project = await this.getProjectById(orgId, projectId);
    if (!project) return false;

    this.projects.delete(projectId);
    for (const [pageId, page] of this.pages.entries()) {
      if (page.projectId === projectId) {
        this.pages.delete(pageId);
      }
    }
    return true;
  }

  async checkMonitoredPageDuplicate(
    projectId: string,
    canonicalUrl: string,
    excludePageId?: string,
  ): Promise<boolean> {
    return Array.from(this.pages.values()).some(
      (p) =>
        p.projectId === projectId &&
        p.canonicalUrl === canonicalUrl &&
        p.id !== excludePageId,
    );
  }

  async createMonitoredPage(
    orgId: string,
    projectId: string,
    userId: string,
    data: CreateMonitoredPageInput,
  ): Promise<MonitoredPage> {
    const project = await this.getProjectById(orgId, projectId);
    if (!project) {
      throw new Error("Project not found.");
    }

    const id = crypto.randomUUID();
    const now = this.nextTimestamp();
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
      createdAt: now,
      updatedAt: now,
    };
    this.pages.set(id, page);
    return page;
  }

  async listMonitoredPages(orgId: string, projectId: string): Promise<MonitoredPage[]> {
    const project = await this.getProjectById(orgId, projectId);
    if (!project) return [];

    return Array.from(this.pages.values())
      .filter((p) => p.organizationId === orgId && p.projectId === projectId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getMonitoredPageById(
    orgId: string,
    projectId: string,
    pageId: string,
  ): Promise<MonitoredPage | null> {
    const page = this.pages.get(pageId);
    if (!page || page.organizationId !== orgId || page.projectId !== projectId) {
      return null;
    }
    return page;
  }

  async updateMonitoredPage(
    orgId: string,
    projectId: string,
    pageId: string,
    data: UpdateMonitoredPageInput,
  ): Promise<MonitoredPage | null> {
    const page = await this.getMonitoredPageById(orgId, projectId, pageId);
    if (!page) return null;

    const updated: MonitoredPage = {
      ...page,
      canonicalUrl: data.canonicalUrl ?? page.canonicalUrl,
      cadence: data.cadence ?? page.cadence,
      status: data.status ?? page.status,
      tags: data.tags ?? page.tags,
      ownerId: data.ownerId !== undefined ? data.ownerId : page.ownerId,
      updatedAt: new Date().toISOString(),
    };
    this.pages.set(pageId, updated);
    return updated;
  }

  async deleteMonitoredPage(
    orgId: string,
    projectId: string,
    pageId: string,
  ): Promise<boolean> {
    const page = await this.getMonitoredPageById(orgId, projectId, pageId);
    if (!page) return false;
    this.pages.delete(pageId);
    return true;
  }
}

describe("Audit Logging Route Instrumentation & Durability", () => {
  const orgId = "org-audit-test-01";
  const userOwner = {
    id: "user-owner-01",
    email: "owner@test.com",
    role: "owner" as Role,
  };

  function createTestFixture(auditStore: InMemoryAuditLogsStore, projectsStore: InMemoryProjectsStore) {
    const auditLogger = new AuditLoggerService(auditStore);

    const app = createApp({
      verifyToken: async (token: string) => {
        if (token === "token-owner") {
          return { id: userOwner.id, email: userOwner.email };
        }
        return null;
      },
      resolveWorkspace: async (user) => {
        return {
          user: { id: user.id, email: user.email },
          profile: null,
          organization: {
            id: orgId,
            name: "Audit Test Org",
            slug: "audit-test-org",
            createdBy: user.id,
            createdAt: "2026-08-27T12:00:00.000Z",
            updatedAt: "2026-08-27T12:00:00.000Z",
          },
          membership: {
            id: "m-owner",
            role: "owner" as Role,
            organizationId: orgId,
            userId: user.id,
            createdAt: "2026-08-27T12:00:00.000Z",
            updatedAt: "2026-08-27T12:00:00.000Z",
          },
          role: "owner" as Role,
        };
      },
      getProjectsStore: () => projectsStore,
      auditLogger,
      getAuditLogStore: () => auditStore,
    });

    return { app, auditStore, projectsStore, auditLogger };
  }

  it("automatically emits audit logs for project.created and project.deleted", async () => {
    const auditStore = new InMemoryAuditLogsStore();
    const projectsStore = new InMemoryProjectsStore();
    const { app } = createTestFixture(auditStore, projectsStore);

    // 1. Create project
    const createRes = await request(app)
      .post("/api/projects")
      .set("Authorization", "Bearer token-owner")
      .set("User-Agent", "TestBrowser/1.0")
      .send({
        name: "E-Commerce Funnel",
        domain: "https://shop.example.com",
      });

    expect(createRes.status).toBe(201);
    const projectId = createRes.body.project.id;

    // Verify audit log for project.created
    expect(auditStore.logs).toHaveLength(1);
    const createLog = auditStore.logs[0];
    expect(createLog.action).toBe("project.created");
    expect(createLog.entity_type).toBe("project");
    expect(createLog.entity_id).toBe(projectId);
    expect(createLog.organization_id).toBe(orgId);
    expect(createLog.actor_user_id).toBe(userOwner.id);
    expect(createLog.actor_role).toBe("owner");
    expect(createLog.user_agent).toBe("TestBrowser/1.0");
    expect(createLog.details).toMatchObject({
      name: "E-Commerce Funnel",
      domain: "shop.example.com",
    });

    // 2. Delete project
    const deleteRes = await request(app)
      .delete(`/api/projects/${projectId}`)
      .set("Authorization", "Bearer token-owner")
      .send();

    expect(deleteRes.status).toBe(200);

    // Verify audit log for project.deleted
    expect(auditStore.logs).toHaveLength(2);
    const deleteLog = auditStore.logs[1];
    expect(deleteLog.action).toBe("project.deleted");
    expect(deleteLog.entity_type).toBe("project");
    expect(deleteLog.entity_id).toBe(projectId);
    expect(deleteLog.details).toEqual({});
  });

  it("automatically emits audit logs for page.created and page.deleted", async () => {
    const auditStore = new InMemoryAuditLogsStore();
    const projectsStore = new InMemoryProjectsStore();
    const { app } = createTestFixture(auditStore, projectsStore);

    const project = await projectsStore.createProject(orgId, userOwner.id, {
      name: "Marketing Portal",
    });

    // 1. Create page
    const createPageRes = await request(app)
      .post(`/api/projects/${project.id}/pages`)
      .set("Authorization", "Bearer token-owner")
      .send({
        canonicalUrl: "https://marketing.example.com/pricing",
        cadence: "weekly",
      });

    expect(createPageRes.status).toBe(201);
    const pageId = createPageRes.body.page.id;

    expect(auditStore.logs).toHaveLength(1);
    const pageLog = auditStore.logs[0];
    expect(pageLog.action).toBe("page.created");
    expect(pageLog.entity_type).toBe("monitored_page");
    expect(pageLog.entity_id).toBe(pageId);
    expect(pageLog.details).toMatchObject({
      canonicalUrl: "https://marketing.example.com/pricing",
      projectId: project.id,
    });

    // 2. Delete page
    const deletePageRes = await request(app)
      .delete(`/api/projects/${project.id}/pages/${pageId}`)
      .set("Authorization", "Bearer token-owner")
      .send();

    expect(deletePageRes.status).toBe(200);

    expect(auditStore.logs).toHaveLength(2);
    const deletePageLog = auditStore.logs[1];
    expect(deletePageLog.action).toBe("page.deleted");
    expect(deletePageLog.entity_type).toBe("monitored_page");
    expect(deletePageLog.entity_id).toBe(pageId);
    expect(deletePageLog.details).toMatchObject({
      projectId: project.id,
    });
  });

  it("automatically emits audit logs for member.invited and member.removed", async () => {
    const auditStore = new InMemoryAuditLogsStore();
    const projectsStore = new InMemoryProjectsStore();
    const { app } = createTestFixture(auditStore, projectsStore);

    // 1. Member invited
    const inviteRes = await request(app)
      .post("/api/workspace/members/invite")
      .set("Authorization", "Bearer token-owner")
      .send({
        email: "newmember@example.com",
        role: "member",
      });

    expect(inviteRes.status).toBe(201);
    expect(auditStore.logs).toHaveLength(1);
    expect(auditStore.logs[0].action).toBe("member.invited");
    expect(auditStore.logs[0].details).toMatchObject({
      email: "newmember@example.com",
      role: "member",
    });

    // 2. Member removed
    const removeRes = await request(app)
      .delete("/api/workspace/members/mem-12345")
      .set("Authorization", "Bearer token-owner")
      .send();

    expect(removeRes.status).toBe(200);
    expect(auditStore.logs).toHaveLength(2);
    expect(auditStore.logs[1].action).toBe("member.removed");
    expect(auditStore.logs[1].entity_id).toBe("mem-12345");
  });

  it("non-blocking: when primary audit log store fails, the underlying mutation succeeds and the event is saved to the outbox", async () => {
    const auditStore = new InMemoryAuditLogsStore();
    const projectsStore = new InMemoryProjectsStore();

    // Simulate database failure during primary audit log insert
    auditStore.log = async () => {
      throw new Error("Simulated Postgres write error during audit logging!");
    };

    const { app } = createTestFixture(auditStore, projectsStore);

    // Perform project creation
    const res = await request(app)
      .post("/api/projects")
      .set("Authorization", "Bearer token-owner")
      .send({
        name: "Critical Enterprise Project",
        domain: "https://enterprise.example.com",
      });

    // The user mutation MUST NOT be failed or blocked by the logger error
    expect(res.status).toBe(201);
    expect(res.body.project).toBeDefined();
    expect(res.body.project.name).toBe("Critical Enterprise Project");

    // The project MUST exist in the projects store
    const storedProject = await projectsStore.getProjectById(orgId, res.body.project.id);
    expect(storedProject).not.toBeNull();

    // The audit event MUST be durably saved in the outbox
    expect(auditStore.outbox).toHaveLength(1);
    const outboxItem = auditStore.outbox[0];
    expect(outboxItem.payload.action).toBe("project.created");
    expect(outboxItem.payload.entityType).toBe("project");
    expect(outboxItem.payload.entityId).toBe(res.body.project.id);
    expect(outboxItem.status).toBe("pending");
    expect(outboxItem.last_error).toContain("Simulated Postgres write error");
  });
});
