// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AuditAccessibilityResponse,
  PageAccessibilityResult,
} from "@pagepilot/contracts";
import {
  ACCESSIBILITY_PROVENANCE_LABEL,
  ACCESSIBILITY_SCHEMA_VERSION,
} from "@pagepilot/contracts";
import { AccessibilityEvidenceCard } from "../src/features/audits/components/accessibility-evidence-card";
import * as auditsApi from "../src/features/audits/api.js";

vi.mock("../src/features/audits/api.js");

describe("AccessibilityEvidenceCard Component", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("shows an empty state for missing evidence and keeps server errors visible", async () => {
    vi.mocked(auditsApi.fetchAuditAccessibility)
      .mockRejectedValueOnce({ status: 404, code: "NOT_FOUND" })
      .mockRejectedValueOnce(new Error("Server unavailable"));
    const { rerender } = render(<AccessibilityEvidenceCard projectId="p" pageId="m" auditRunId="one" />);
    expect(await screen.findByTestId("accessibility-empty-state")).toBeTruthy();
    expect(screen.queryByTestId("accessibility-error")).toBeNull();
    rerender(<AccessibilityEvidenceCard projectId="p" pageId="m" auditRunId="two" />);
    expect(await screen.findByTestId("accessibility-error")).toBeTruthy();
  });

  const sampleMobileResult: PageAccessibilityResult = {
    id: "770e8400-e29b-41d4-a716-446655440001",
    auditRunId: "770e8400-e29b-41d4-a716-446655440002",
    monitoredPageId: "770e8400-e29b-41d4-a716-446655440003",
    projectId: "770e8400-e29b-41d4-a716-446655440004",
    organizationId: "770e8400-e29b-41d4-a716-446655440005",
    strategy: "mobile",
    status: "completed",
    violationsCount: 2,
    passesCount: 24,
    incompleteCount: 1,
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
        description:
          "Ensures the contrast between foreground and background colors meets WCAG 2 AA contrast ratio thresholds",
        help: "Elements must have sufficient color contrast",
        helpUrl: "https://dequeuniversity.com/rules/axe/4.10/color-contrast",
        nodesCount: 1,
        nodes: [
          {
            target: ["button.cta-btn", "span.label"],
            html: '<button class="cta-btn"><span class="label">Get Started</span></button>',
            failureSummary:
              "Fix any of the following: Element has insufficient color contrast of 2.8:1 (foreground color: #777777, background color: #ffffff, font size: 12.0pt, font weight: normal). Expected contrast ratio of 4.5:1",
          },
        ],
        tags: ["wcag2aa", "wcag143"],
      },
      {
        ruleId: "image-alt",
        impact: "critical",
        description: "Ensures <img> elements have alternate text or a role of none or presentation",
        help: "Images must have alternate text",
        helpUrl: "https://dequeuniversity.com/rules/axe/4.10/image-alt",
        nodesCount: 1,
        nodes: [
          {
            target: ["img.logo"],
            html: '<img class="logo" src="/logo.png" />',
            failureSummary:
              "Fix any of the following: Element does not have an alt attribute",
          },
        ],
        tags: ["wcag2a", "wcag111"],
      },
    ],
    provenance: ACCESSIBILITY_PROVENANCE_LABEL,
    provider: "axe-core",
    schemaVersion: ACCESSIBILITY_SCHEMA_VERSION,
    errorMessage: null,
    createdAt: "2026-09-08T12:00:00.000Z",
  };

  const sampleDesktopResult: PageAccessibilityResult = {
    ...sampleMobileResult,
    id: "770e8400-e29b-41d4-a716-446655440006",
    strategy: "desktop",
    violationsCount: 0,
    passesCount: 26,
    incompleteCount: 0,
    impactSummary: {
      critical: 0,
      serious: 0,
      moderate: 0,
      minor: 0,
      unknown: 0,
      total: 0,
    },
    violations: [],
  };

  const sampleResponse: AuditAccessibilityResponse = {
    auditRunId: "770e8400-e29b-41d4-a716-446655440002",
    monitoredPageId: "770e8400-e29b-41d4-a716-446655440003",
    targetUrl: "https://example.com",
    mobile: sampleMobileResult,
    desktop: sampleDesktopResult,
    provenance: ACCESSIBILITY_PROVENANCE_LABEL,
  };

  it("renders card with AUTOMATED ACCESSIBILITY EVIDENCE provenance badge", () => {
    render(
      <AccessibilityEvidenceCard
        projectId="p1"
        pageId="pg1"
        auditRunId="r1"
        initialData={sampleResponse}
      />
    );

    expect(
      screen.getByText("Automated Accessibility Evaluation (axe-core)")
    ).toBeDefined();
    const badge = screen.getByTestId("accessibility-provenance-badge");
    expect(badge).toBeDefined();
    expect(badge.textContent).toContain(ACCESSIBILITY_PROVENANCE_LABEL);
    expect(screen.getByText("WCAG 2.1 AA")).toBeDefined();
  });

  it("renders metric summary cards and impact breakdown", () => {
    render(
      <AccessibilityEvidenceCard
        projectId="p1"
        pageId="pg1"
        auditRunId="r1"
        initialData={sampleResponse}
      />
    );

    expect(screen.getByText("Violations")).toBeDefined();
    expect(screen.getByText("Passing Rules")).toBeDefined();
    expect(screen.getByText("Incomplete / Review")).toBeDefined();
    expect(screen.getByText("Critical & Serious")).toBeDefined();

    expect(screen.getByText("Critical: 1")).toBeDefined();
    expect(screen.getByText("Serious: 1")).toBeDefined();
  });

  it("displays violations list and expands element diagnostic evidence", () => {
    render(
      <AccessibilityEvidenceCard
        projectId="p1"
        pageId="pg1"
        auditRunId="r1"
        initialData={sampleResponse}
      />
    );

    expect(screen.getByText("color-contrast")).toBeDefined();
    expect(screen.getByText("image-alt")).toBeDefined();

    const violationItems = screen.getAllByTestId("accessibility-violation-item");
    expect(violationItems).toHaveLength(2);

    // Expand color-contrast violation
    fireEvent.click(screen.getByText("color-contrast"));

    // Check bounded diagnostic element evidence
    const selector = screen.getByTestId("accessibility-node-target");
    expect(selector).toBeDefined();
    expect(selector.textContent).toContain("button.cta-btn span.label");

    const htmlSnippet = screen.getByTestId("accessibility-node-html");
    expect(htmlSnippet).toBeDefined();
    expect(htmlSnippet.textContent).toContain('<button class="cta-btn">');

    const failureSummary = screen.getByTestId("accessibility-failure-summary");
    expect(failureSummary).toBeDefined();
    expect(failureSummary.textContent).toContain("insufficient color contrast");
  });

  it("switches strategy to desktop and shows clean state when 0 violations exist", () => {
    render(
      <AccessibilityEvidenceCard
        projectId="p1"
        pageId="pg1"
        auditRunId="r1"
        initialData={sampleResponse}
      />
    );

    const desktopBtn = screen.getByTestId("accessibility-strategy-desktop");
    fireEvent.click(desktopBtn);

    const cleanState = screen.getByTestId("accessibility-clean-state");
    expect(cleanState).toBeDefined();
    expect(cleanState.textContent).toContain(
      "No Accessibility Violations Detected"
    );
  });

  it("handles loading state when fetching via api", async () => {
    vi.mocked(auditsApi.fetchAuditAccessibility).mockReturnValue(
      new Promise(() => {}) // pending
    );

    render(
      <AccessibilityEvidenceCard
        projectId="p1"
        pageId="pg1"
        auditRunId="r1"
      />
    );

    expect(screen.getByTestId("accessibility-loading")).toBeDefined();
  });

  it("handles error state when fetch fails", async () => {
    vi.mocked(auditsApi.fetchAuditAccessibility).mockRejectedValue(
      new Error("Network connection dropped")
    );

    render(
      <AccessibilityEvidenceCard
        projectId="p1"
        pageId="pg1"
        auditRunId="r1"
      />
    );

    await waitFor(() => {
      const err = screen.getByTestId("accessibility-error");
      expect(err).toBeDefined();
      expect(err.textContent).toContain("Network connection dropped");
    });
  });
});
