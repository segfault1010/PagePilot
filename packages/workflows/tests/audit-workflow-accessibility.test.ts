import { describe, expect, it, vi } from "vitest";
import { AUDIT_CATEGORIES } from "@pagepilot/contracts";
import type { CategoryReport } from "@pagepilot/contracts";
import { MockAccessibilityProvider } from "@pagepilot/audit-engine";
import { createAuditWorkflow } from "../src/functions/audit-workflow.js";
import type { WorkflowDeps, WorkflowAccessibilityStore } from "../src/types.js";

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
  })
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

describe("Audit Workflow Step 8 — Evaluate Page Accessibility", () => {
  it("successfully evaluates and persists both mobile and desktop accessibility evaluations", async () => {
    const inngest = createMockInngest();
    const persistedRecords: any[] = [];

    const mockAccessibilityStore: WorkflowAccessibilityStore = {
      getAccessibilityResults: vi.fn().mockResolvedValue([]),
      persistAccessibilityResult: vi.fn().mockImplementation(async (record) => {
        const item = {
          id: `550e8400-e29b-41d4-a716-${persistedRecords.length + 1}`,
          ...record,
        };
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
      persistCompletedAudit: vi
        .fn()
        .mockResolvedValue({ auditReportId: "550e8400-e29b-41d4-a716-446655440099" }),
      getPreviousSuccessfulAuditReport: vi.fn().mockResolvedValue(null),
      persistAlert: vi
        .fn()
        .mockResolvedValue({ isExisting: false, isSuppressed: false, alert: { id: "alt-1" } }),
    };

    const mockAccessibilityProvider = new MockAccessibilityProvider();

    const deps: WorkflowDeps = {
      auditStore: mockAuditStore,
      accessibilityStore: mockAccessibilityStore,
      accessibilityProvider: mockAccessibilityProvider,
      analyzeUrl: vi.fn().mockResolvedValue({
        ok: true,
        report: mockStaticReport,
      }),
      client: inngest as any,
    };

    const workflow = createAuditWorkflow(deps) as any;
    const step = createMockStep();

    const outcome = await workflow.fn({
      event: {
        data: {
          auditRunId: VALID_RUN_ID,
          organizationId: VALID_ORG_ID,
          projectId: VALID_PROJECT_ID,
          monitoredPageId: VALID_PAGE_ID,
          targetUrl: "https://example.com",
        },
      },
      step,
    });

    expect(outcome.ok).toBe(true);
    expect(outcome.accessibilityStatus).toBe("completed");
    expect(outcome.accessibilityCount).toBe(2);

    // Verify persisted records
    expect(persistedRecords).toHaveLength(2);
    const mobileRecord = persistedRecords.find((r) => r.strategy === "mobile");
    const desktopRecord = persistedRecords.find((r) => r.strategy === "desktop");

    expect(mobileRecord).toBeDefined();
    expect(desktopRecord).toBeDefined();
    expect(mobileRecord.violationsCount).toBe(2);
    expect(mobileRecord.passesCount).toBe(32);
    expect(mobileRecord.impactSummary.critical).toBe(1);
    expect(mobileRecord.impactSummary.serious).toBe(1);

    // Invariance: static audit score is unmodified
    expect(outcome.overallScore).toBe(82);
  });

  it("handles replay idempotency: skips evaluation when accessibility results already exist", async () => {
    const inngest = createMockInngest();
    const existingResults = [
      { strategy: "mobile", status: "completed" },
      { strategy: "desktop", status: "completed" },
    ];

    const mockAccessibilityStore: WorkflowAccessibilityStore = {
      getAccessibilityResults: vi.fn().mockResolvedValue(existingResults),
      persistAccessibilityResult: vi.fn(),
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
      persistCompletedAudit: vi
        .fn()
        .mockResolvedValue({ auditReportId: "550e8400-e29b-41d4-a716-446655440099" }),
      getPreviousSuccessfulAuditReport: vi.fn().mockResolvedValue(null),
      persistAlert: vi
        .fn()
        .mockResolvedValue({ isExisting: false, isSuppressed: false, alert: { id: "alt-1" } }),
    };

    const mockAccessibilityProvider = new MockAccessibilityProvider();
    const evaluateBothSpy = vi.spyOn(mockAccessibilityProvider, "evaluateBoth");

    const deps: WorkflowDeps = {
      auditStore: mockAuditStore,
      accessibilityStore: mockAccessibilityStore,
      accessibilityProvider: mockAccessibilityProvider,
      analyzeUrl: vi.fn().mockResolvedValue({
        ok: true,
        report: mockStaticReport,
      }),
      client: inngest as any,
    };

    const workflow = createAuditWorkflow(deps) as any;
    const step = createMockStep();

    const outcome = await workflow.fn({
      event: {
        data: {
          auditRunId: VALID_RUN_ID,
          organizationId: VALID_ORG_ID,
          projectId: VALID_PROJECT_ID,
          monitoredPageId: VALID_PAGE_ID,
          targetUrl: "https://example.com",
        },
      },
      step,
    });

    expect(outcome.accessibilityStatus).toBe("already_completed");
    expect(evaluateBothSpy).not.toHaveBeenCalled();
    expect(mockAccessibilityStore.persistAccessibilityResult).not.toHaveBeenCalled();
  });

  it("failure isolation: provider error does not fail the static audit report or downstream alerts", async () => {
    const inngest = createMockInngest();
    const recordFailureMock = vi.fn().mockResolvedValue(undefined);

    const mockAccessibilityStore: WorkflowAccessibilityStore = {
      getAccessibilityResults: vi.fn().mockResolvedValue([]),
      persistAccessibilityResult: vi.fn(),
      recordAccessibilityFailure: recordFailureMock,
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
      persistCompletedAudit: vi
        .fn()
        .mockResolvedValue({ auditReportId: "550e8400-e29b-41d4-a716-446655440099" }),
      getPreviousSuccessfulAuditReport: vi.fn().mockResolvedValue(null),
      persistAlert: vi
        .fn()
        .mockResolvedValue({ isExisting: false, isSuppressed: false, alert: { id: "alt-1" } }),
    };

    const mockAccessibilityProvider = new MockAccessibilityProvider({
      simulateFailure: true,
      failureMessage: "Navigation timeout inside browser context",
    });
    // Force evaluateBoth to throw an unexpected exception
    vi.spyOn(mockAccessibilityProvider, "evaluateBoth").mockRejectedValue(
      new Error("Browser process disconnected unexpectedly")
    );

    const deps: WorkflowDeps = {
      auditStore: mockAuditStore,
      accessibilityStore: mockAccessibilityStore,
      accessibilityProvider: mockAccessibilityProvider,
      analyzeUrl: vi.fn().mockResolvedValue({
        ok: true,
        report: mockStaticReport,
      }),
      client: inngest as any,
    };

    const workflow = createAuditWorkflow(deps) as any;
    const step = createMockStep();

    const outcome = await workflow.fn({
      event: {
        data: {
          auditRunId: VALID_RUN_ID,
          organizationId: VALID_ORG_ID,
          projectId: VALID_PROJECT_ID,
          monitoredPageId: VALID_PAGE_ID,
          targetUrl: "https://example.com",
        },
      },
      step,
    });

    expect(outcome.ok).toBe(true);
    expect(outcome.accessibilityStatus).toBe("failed");
    expect(outcome.status).toBe("completed");
    expect(outcome.overallScore).toBe(82);

    // Verified failure recording was called
    expect(recordFailureMock).toHaveBeenCalledWith(
      expect.objectContaining({
        auditRunId: VALID_RUN_ID,
        strategy: "mobile",
        errorMessage: expect.stringContaining("Browser process disconnected"),
      })
    );
  });
});
