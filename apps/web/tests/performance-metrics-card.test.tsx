// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuditPerformanceResponse, PagePerformanceResult } from "@pagepilot/contracts";
import {
  PERFORMANCE_PROVENANCE_LABEL,
  PERFORMANCE_SCHEMA_VERSION,
} from "@pagepilot/contracts";
import { PerformanceMetricsCard } from "../src/features/audits/components/performance-metrics-card";
import * as auditsApi from "../src/features/audits/api.js";

vi.mock("../src/features/audits/api.js");

describe("PerformanceMetricsCard Component", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("shows an empty state for missing evidence and keeps server errors visible", async () => {
    vi.mocked(auditsApi.fetchAuditPerformance)
      .mockRejectedValueOnce({ status: 404, code: "NOT_FOUND" })
      .mockRejectedValueOnce(new Error("Server unavailable"));
    const { rerender } = render(<PerformanceMetricsCard projectId="p" pageId="m" auditRunId="one" />);
    expect(await screen.findByTestId("performance-empty")).toBeTruthy();
    expect(screen.queryByTestId("performance-error")).toBeNull();
    rerender(<PerformanceMetricsCard projectId="p" pageId="m" auditRunId="two" />);
    expect(await screen.findByTestId("performance-error")).toBeTruthy();
  });

  const sampleMobileResult: PagePerformanceResult = {
    id: "660e8400-e29b-41d4-a716-446655440001",
    auditRunId: "660e8400-e29b-41d4-a716-446655440002",
    monitoredPageId: "660e8400-e29b-41d4-a716-446655440003",
    projectId: "660e8400-e29b-41d4-a716-446655440004",
    organizationId: "660e8400-e29b-41d4-a716-446655440005",
    strategy: "mobile",
    status: "completed",
    performanceScore: 88,
    labMetrics: {
      performanceScore: 88,
      lcp: { name: "lcp", label: "LCP", value: 2400, unit: "ms", rating: "good" },
      cls: { name: "cls", label: "CLS", value: 0.04, unit: "unitless", rating: "good" },
      fcp: { name: "fcp", label: "FCP", value: 1600, unit: "ms", rating: "good" },
      tbt: { name: "tbt", label: "TBT", value: 180, unit: "ms", rating: "good" },
      speedIndex: { name: "speedIndex", label: "Speed Index", value: 2900, unit: "ms", rating: "needs_improvement" },
      ttfb: { name: "ttfb", label: "TTFB", value: 450, unit: "ms", rating: "good" },
    },
    fieldMetrics: {
      hasFieldData: true,
      lcp: { name: "lcp", label: "LCP", value: 2100, unit: "ms", rating: "good" },
      cls: { name: "cls", label: "CLS", value: 0.02, unit: "unitless", rating: "good" },
      inp: null, // Synthetic lab cannot measure INP; no CruX field data for INP
      fcp: { name: "fcp", label: "FCP", value: 1400, unit: "ms", rating: "good" },
      ttfb: { name: "ttfb", label: "TTFB", value: 380, unit: "ms", rating: "good" },
    },
    opportunities: [
      {
        id: "render-blocking-resources",
        title: "Eliminate render-blocking resources",
        description: "Resources are blocking the first paint of your page.",
        estimatedSavingsMs: 320,
      },
      {
        id: "modern-image-formats",
        title: "Serve images in next-gen formats",
        description: "Image formats like WebP and AVIF often provide better compression than PNG or JPEG.",
        estimatedSavingsBytes: 245760,
      },
    ],
    provenance: PERFORMANCE_PROVENANCE_LABEL,
    provider: "google_pagespeed_insights",
    schemaVersion: PERFORMANCE_SCHEMA_VERSION,
    errorMessage: null,
    createdAt: "2026-09-07T12:00:00.000Z",
  };

  const sampleDesktopResult: PagePerformanceResult = {
    ...sampleMobileResult,
    id: "660e8400-e29b-41d4-a716-446655440006",
    strategy: "desktop",
    performanceScore: 97,
    labMetrics: {
      ...sampleMobileResult.labMetrics!,
      lcp: { name: "lcp", label: "LCP", value: 1100, unit: "ms", rating: "good" },
      cls: { name: "cls", label: "CLS", value: 0.01, unit: "unitless", rating: "good" },
      tbt: { name: "tbt", label: "TBT", value: 40, unit: "ms", rating: "good" },
    },
    fieldMetrics: {
      ...sampleMobileResult.fieldMetrics!,
      inp: { name: "inp", label: "INP", value: 120, unit: "ms", rating: "good" }, // Real CruX data available
    },
  };

  const sampleResponse: AuditPerformanceResponse = {
    auditRunId: "660e8400-e29b-41d4-a716-446655440002",
    monitoredPageId: "660e8400-e29b-41d4-a716-446655440003",
    targetUrl: "https://example.com",
    mobile: sampleMobileResult,
    desktop: sampleDesktopResult,
    provenance: PERFORMANCE_PROVENANCE_LABEL,
  };

  it("renders card with MEASURED PERFORMANCE EVIDENCE provenance badge", () => {
    render(<PerformanceMetricsCard performanceData={sampleResponse} />);

    expect(screen.getByText("Performance Intelligence (Lighthouse / PSI)")).toBeDefined();
    const badge = screen.getByTestId("performance-provenance-badge");
    expect(badge).toBeDefined();
    expect(badge.textContent).toContain(PERFORMANCE_PROVENANCE_LABEL);
  });

  it("defaults to Mobile strategy and allows switching to Desktop", () => {
    render(<PerformanceMetricsCard performanceData={sampleResponse} />);

    // Mobile is selected by default (score = 88)
    const scoreVal = screen.getByTestId("lighthouse-score-value");
    expect(scoreVal.textContent).toBe("88");

    // Click Desktop
    const desktopBtn = screen.getByTestId("strategy-desktop-btn");
    fireEvent.click(desktopBtn);

    // Desktop score is 97
    expect(scoreVal.textContent).toBe("97");

    // Switch back to Mobile
    const mobileBtn = screen.getByTestId("strategy-mobile-btn");
    fireEvent.click(mobileBtn);
    expect(scoreVal.textContent).toBe("88");
  });

  it("distinguishes field vs lab values and shows surrogate explanation when field INP is unavailable", () => {
    render(<PerformanceMetricsCard performanceData={sampleResponse} />);

    // On mobile, INP is null in fieldMetrics
    const surrogateExp = screen.getByTestId("inp-surrogate-explanation");
    expect(surrogateExp.textContent).toContain("INP requires real user interaction");
    expect(surrogateExp.textContent).toContain("Total Blocking Time");
    expect(surrogateExp.textContent).toContain("180ms"); // lab TBT formatted
  });

  it("displays real-user INP when CruX field data is present", () => {
    render(<PerformanceMetricsCard performanceData={sampleResponse} />);

    // Switch to desktop where field INP = 120ms
    const desktopBtn = screen.getByTestId("strategy-desktop-btn");
    fireEvent.click(desktopBtn);

    const surrogateExp = screen.getByTestId("inp-surrogate-explanation");
    expect(surrogateExp.textContent).toContain("Real-user INP measured from Chrome UX Report");
    expect(screen.getByText("120ms")).toBeDefined();
  });

  it("renders diagnostic lab metrics and actionable opportunities", () => {
    render(<PerformanceMetricsCard performanceData={sampleResponse} />);

    expect(screen.getByText("First Contentful Paint")).toBeDefined();
    expect(screen.getByText("Total Blocking Time")).toBeDefined();
    expect(screen.getByText("Speed Index")).toBeDefined();
    expect(screen.getByText("Time to First Byte")).toBeDefined();

    expect(screen.getByText("Eliminate render-blocking resources")).toBeDefined();
    expect(screen.getByText("Serve images in next-gen formats")).toBeDefined();
    expect(screen.getByText(/Save ~320 ms/)).toBeDefined();
    expect(screen.getByText(/Save ~240 KiB/)).toBeDefined();
  });

  it("renders loading, error, and empty states properly", async () => {
    const { unmount: unmountLoading } = render(<PerformanceMetricsCard isLoading={true} />);
    expect(screen.getByTestId("performance-loading")).toBeDefined();
    unmountLoading();

    const { unmount: unmountError } = render(
      <PerformanceMetricsCard error="Network timeout calling PageSpeed API" />
    );
    expect(screen.getByTestId("performance-error")).toBeDefined();
    expect(screen.getByText(/Network timeout calling PageSpeed API/)).toBeDefined();
    unmountError();

    const { unmount: unmountEmpty } = render(
      <PerformanceMetricsCard
        performanceData={{
          auditRunId: "660e8400-e29b-41d4-a716-446655440002",
          monitoredPageId: "660e8400-e29b-41d4-a716-446655440003",
          targetUrl: "https://example.com",
          mobile: null,
          desktop: null,
          provenance: PERFORMANCE_PROVENANCE_LABEL,
        }}
      />
    );
    expect(screen.getByTestId("performance-empty")).toBeDefined();
    unmountEmpty();
  });

  it("renders failed status if viewport measurement failed", () => {
    const failedResult: PagePerformanceResult = {
      ...sampleMobileResult,
      status: "failed",
      errorMessage: "Target server returned 503 Service Unavailable",
      performanceScore: null,
      labMetrics: null,
      fieldMetrics: null,
      opportunities: [],
    };

    render(
      <PerformanceMetricsCard
        performanceData={{
          auditRunId: failedResult.auditRunId,
          monitoredPageId: "660e8400-e29b-41d4-a716-446655440003",
          targetUrl: "https://example.com",
          mobile: failedResult,
          desktop: null,
          provenance: PERFORMANCE_PROVENANCE_LABEL,
        }}
      />
    );

    expect(screen.getByTestId("performance-failed")).toBeDefined();
    expect(screen.getByText(/Target server returned 503/)).toBeDefined();
  });

  it("fetches performance data from API when not passed as props", async () => {
    vi.mocked(auditsApi.fetchAuditPerformance).mockResolvedValueOnce(sampleResponse);

    render(
      <PerformanceMetricsCard
        projectId="test-project"
        pageId="test-page"
        auditRunId="test-run"
      />
    );

    expect(screen.getByTestId("performance-loading")).toBeDefined();

    await waitFor(() => {
      expect(screen.getByTestId("performance-metrics-card")).toBeDefined();
      expect(screen.getByTestId("lighthouse-score-value").textContent).toBe("88");
    });

    expect(auditsApi.fetchAuditPerformance).toHaveBeenCalledWith(
      "test-project",
      "test-page",
      "test-run"
    );
  });
});
