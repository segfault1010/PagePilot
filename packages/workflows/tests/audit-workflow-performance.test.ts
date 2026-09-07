import { describe, expect, it, vi } from "vitest";
import { AUDIT_CATEGORIES } from "@pagepilot/contracts";
import type { CategoryReport } from "@pagepilot/contracts";
import { MockPerformanceProvider } from "@pagepilot/audit-engine";
import { createAuditWorkflow } from "../src/functions/audit-workflow.js";
import type { WorkflowDeps, WorkflowPerformanceStore } from "../src/types.js";

const VALID_RUN_ID = "550e8400-e29b-41d4-a716-446655440001";
const VALID_ORG_ID = "550e8400-e29b-41d4-a716-446655440002";
const VALID_PROJECT_ID = "550e8400-e29b-41d4-a716-446655440003";
const VALID_PAGE_ID = "550e8400-e29b-41d4-a716-446655440004";

function createMockInngest() {
  return {
    createFunction: vi.fn((_config: any, ...rest: any[]) => {
      const handler = rest.length === 1 ? rest[0] : rest[1];
      return { fn: handler };
    }),
    send: vi.fn().mockResolvedValue({ ids: ["evt-1"] }),
  };
}

function createMockStep() {
  return {
    run: vi.fn(async (_name, fn) => await fn()),
  };
}

const placeholderCategories: CategoryReport[] = AUDIT_CATEGORIES.map(
  (category) => ({
    category,
    score: 80,
    confidence: "blended",
    severity: "low",
    explanation: "Sample explanation.",
    findings: [],
  }),
);

const mockStaticReport: any = {
  source: {
    requestedUrl: "https://example.com",
    finalUrl: "https://example.com/",
    analyzedAt: "2026-08-28T12:00:00.000Z",
    title: "Example Landing Page",
  },
  overallScore: 82,
  scoreConfidence: "blended",
  summary: "Good landing page with clear CTA",
  categories: placeholderCategories,
  topProblems: [],
  quickWins: [],
  detailedRecommendations: [],
  observedSignals: [],
  scoringVersion: "1.0.0",
  modelInfo: { name: "gemini-3.6-flash" },
  auditedAt: new Date().toISOString(),
};

describe("Audit Workflow Step 7 — Measure Page Performance", () => {
  it("successfully measures and persists both mobile and desktop performance metrics", async () => {
    const inngest = createMockInngest();
    const persistedRecords: any[] = [];

    const mockPerformanceStore: WorkflowPerformanceStore = {
      getPerformanceMetrics: vi.fn().mockResolvedValue([]),
      persistPerformanceMetrics: vi.fn().mockImplementation(async (record) => {
        const item = { id: `550e8400-e29b-41d4-a716-${persistedRecords.length + 1}`, ...record };
        persistedRecords.push(item);
        return item;
      }),
    };

    const mockAuditStore: any = {
      getAuditRun: vi.fn().mockResolvedValue({
        id: VALID_RUN_ID,
        organizationId: VALID_ORG_ID,
        projectId: VALID_PROJECT_ID,
        monitoredPageId: VALID_PAGE_ID,
        status: "requested",
      }),
      getMonitoredPage: vi.fn().mockResolvedValue({
        id: VALID_PAGE_ID,
        canonicalUrl: "https://example.com",
      }),
      claimRunForExecution: vi.fn().mockResolvedValue({ state: "claimed" }),
      persistCompletedAudit: vi.fn().mockResolvedValue({ auditReportId: "550e8400-e29b-41d4-a716-446655440099" }),
      getPreviousSuccessfulAuditReport: vi.fn().mockResolvedValue(null),
      persistAlert: vi.fn().mockResolvedValue({ isExisting: false, isSuppressed: false, alert: { id: "alt-1" } }),
    };

    const mockPerformanceProvider = new MockPerformanceProvider({
      mobileScore: 86,
      desktopScore: 94,
    });

    const deps: WorkflowDeps = {
      auditStore: mockAuditStore,
      performanceStore: mockPerformanceStore,
      performanceProvider: mockPerformanceProvider,
      analyzeUrl: vi.fn().mockResolvedValue({
        ok: true,
        report: mockStaticReport,
      }),
      client: inngest as any,
    };

    const workflowHandler = createAuditWorkflow(deps);
    const step = createMockStep();
    const fn = (workflowHandler as any)["fn"];

    const result = await fn({
      event: {
        data: {
          auditRunId: VALID_RUN_ID,
          organizationId: VALID_ORG_ID,
          projectId: VALID_PROJECT_ID,
          monitoredPageId: VALID_PAGE_ID,
        },
      },
      step,
    } as any);

    expect(result.status).toBe("completed");
    expect(result.overallScore).toBe(82); // Static score intact!
    expect(result.performanceStatus).toBe("completed");
    expect(result.performanceCount).toBe(2);

    expect(persistedRecords).toHaveLength(2);
    expect(persistedRecords[0].strategy).toBe("mobile");
    expect(persistedRecords[0].performanceScore).toBe(86);
    expect(persistedRecords[1].strategy).toBe("desktop");
    expect(persistedRecords[1].performanceScore).toBe(94);
  });

  it("skips execution on workflow replay when performance metrics already exist (idempotency)", async () => {
    const inngest = createMockInngest();

    const mockPerformanceStore: WorkflowPerformanceStore = {
      getPerformanceMetrics: vi.fn().mockResolvedValue([
        { id: "p-1", strategy: "mobile", status: "completed" },
        { id: "p-2", strategy: "desktop", status: "completed" },
      ] as any),
      persistPerformanceMetrics: vi.fn(),
    };

    const mockAuditStore: any = {
      getAuditRun: vi.fn().mockResolvedValue({
        id: VALID_RUN_ID,
        organizationId: VALID_ORG_ID,
        projectId: VALID_PROJECT_ID,
        monitoredPageId: VALID_PAGE_ID,
        status: "requested",
      }),
      getMonitoredPage: vi.fn().mockResolvedValue({
        id: VALID_PAGE_ID,
        canonicalUrl: "https://example.com",
      }),
      claimRunForExecution: vi.fn().mockResolvedValue({ state: "claimed" }),
      persistCompletedAudit: vi.fn().mockResolvedValue({ auditReportId: "550e8400-e29b-41d4-a716-446655440099" }),
      getPreviousSuccessfulAuditReport: vi.fn().mockResolvedValue(null),
    };

    const mockPerformanceProvider = new MockPerformanceProvider();
    const auditBothSpy = vi.spyOn(mockPerformanceProvider, "auditBoth");

    const deps: WorkflowDeps = {
      auditStore: mockAuditStore,
      performanceStore: mockPerformanceStore,
      performanceProvider: mockPerformanceProvider,
      analyzeUrl: vi.fn().mockResolvedValue({
        ok: true,
        report: mockStaticReport,
      }),
      client: inngest as any,
    };

    const workflowHandler = createAuditWorkflow(deps);
    const step = createMockStep();
    const fn = (workflowHandler as any)["fn"];

    const result = await fn({
      event: {
        data: {
          auditRunId: VALID_RUN_ID,
          organizationId: VALID_ORG_ID,
          projectId: VALID_PROJECT_ID,
          monitoredPageId: VALID_PAGE_ID,
        },
      },
      step,
    } as any);

    expect(result.performanceStatus).toBe("already_completed");
    expect(auditBothSpy).not.toHaveBeenCalled();
    expect(mockPerformanceStore.persistPerformanceMetrics).not.toHaveBeenCalled();
  });

  it("isolates performance provider failure so static audit completes and alerts dispatch normally", async () => {
    const inngest = createMockInngest();

    const recordFailureMock = vi.fn().mockResolvedValue(undefined);
    const mockPerformanceStore: WorkflowPerformanceStore = {
      getPerformanceMetrics: vi.fn().mockResolvedValue([]),
      persistPerformanceMetrics: vi.fn(),
      recordPerformanceFailure: recordFailureMock,
    };

    const mockAuditStore: any = {
      getAuditRun: vi.fn().mockResolvedValue({
        id: VALID_RUN_ID,
        organizationId: VALID_ORG_ID,
        projectId: VALID_PROJECT_ID,
        monitoredPageId: VALID_PAGE_ID,
        status: "requested",
      }),
      getMonitoredPage: vi.fn().mockResolvedValue({
        id: VALID_PAGE_ID,
        canonicalUrl: "https://example.com",
      }),
      claimRunForExecution: vi.fn().mockResolvedValue({ state: "claimed" }),
      persistCompletedAudit: vi.fn().mockResolvedValue({ auditReportId: "550e8400-e29b-41d4-a716-446655440099" }),
      getPreviousSuccessfulAuditReport: vi.fn().mockResolvedValue(null),
    };

    // Failing provider (e.g. Rate limit or timeout)
    const failingProvider = {
      audit: vi.fn().mockRejectedValue(new Error("PageSpeed API quota exceeded (429)")),
      auditBoth: vi.fn().mockRejectedValue(new Error("PageSpeed API quota exceeded (429)")),
    };

    const deps: WorkflowDeps = {
      auditStore: mockAuditStore,
      performanceStore: mockPerformanceStore,
      performanceProvider: failingProvider as any,
      analyzeUrl: vi.fn().mockResolvedValue({
        ok: true,
        report: mockStaticReport,
      }),
      client: inngest as any,
    };

    const workflowHandler = createAuditWorkflow(deps);
    const step = createMockStep();
    const fn = (workflowHandler as any)["fn"];

    const result = await fn({
      event: {
        data: {
          auditRunId: VALID_RUN_ID,
          organizationId: VALID_ORG_ID,
          projectId: VALID_PROJECT_ID,
          monitoredPageId: VALID_PAGE_ID,
        },
      },
      step,
    } as any);

    // CRITICAL INVARIANT: Static audit is NOT failed or invalidated
    expect(result.status).toBe("completed");
    expect(result.overallScore).toBe(82);
    expect(result.auditReportId).toBe("550e8400-e29b-41d4-a716-446655440099");

    // Performance failure isolated cleanly
    expect(result.performanceStatus).toBe("failed");
    expect(recordFailureMock).toHaveBeenCalledWith(
      expect.objectContaining({
        auditRunId: VALID_RUN_ID,
        strategy: "mobile",
        errorMessage: expect.stringContaining("PageSpeed API quota exceeded"),
      })
    );
  });
});
