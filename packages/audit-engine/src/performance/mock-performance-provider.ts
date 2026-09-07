import {
  ratePerformanceMetric,
  type FieldPerformanceMetrics,
  type LabPerformanceMetrics,
  type PerformanceOpportunity,
} from "@pagepilot/contracts";
import type {
  DualPerformanceAuditResult,
  PerformanceAuditProvider,
  PerformanceAuditRequest,
  PerformanceAuditResult,
} from "./performance-types.js";

export interface MockPerformanceProviderOptions {
  mobileScore?: number;
  desktopScore?: number;
  hasFieldData?: boolean;
  simulateFailure?: "none" | "mobile" | "desktop" | "both";
  delayMs?: number;
  errorMessage?: string;
}

export class MockPerformanceProvider implements PerformanceAuditProvider {
  private options: MockPerformanceProviderOptions;

  constructor(options: MockPerformanceProviderOptions = {}) {
    this.options = {
      mobileScore: 88,
      desktopScore: 95,
      hasFieldData: true,
      simulateFailure: "none",
      delayMs: 0,
      errorMessage: "Simulated performance audit failure",
      ...options,
    };
  }

  async audit(request: PerformanceAuditRequest): Promise<PerformanceAuditResult> {
    if (this.options.delayMs && this.options.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.options.delayMs));
    }

    const strategy = request.strategy;
    const shouldFail =
      this.options.simulateFailure === "both" ||
      (strategy === "mobile" && this.options.simulateFailure === "mobile") ||
      (strategy === "desktop" && this.options.simulateFailure === "desktop");

    if (shouldFail) {
      return {
        strategy,
        status: "failed",
        performanceScore: null,
        labMetrics: {
          performanceScore: null,
          lcp: { name: "lcp", label: "Largest Contentful Paint", value: null, unit: "ms", rating: "unavailable" },
          cls: { name: "cls", label: "Cumulative Layout Shift", value: null, unit: "unitless", rating: "unavailable" },
          fcp: { name: "fcp", label: "First Contentful Paint", value: null, unit: "ms", rating: "unavailable" },
          tbt: { name: "tbt", label: "Total Blocking Time", value: null, unit: "ms", rating: "unavailable" },
          speedIndex: { name: "speedIndex", label: "Speed Index", value: null, unit: "ms", rating: "unavailable" },
        },
        fieldMetrics: null,
        opportunities: [],
        errorMessage: this.options.errorMessage,
      };
    }

    const isMobile = strategy === "mobile";
    const performanceScore = isMobile
      ? (this.options.mobileScore ?? 88)
      : (this.options.desktopScore ?? 95);

    const lcpMs = isMobile ? 2200 : 1200;
    const clsVal = isMobile ? 0.045 : 0.012;
    const fcpMs = isMobile ? 1400 : 800;
    const tbtMs = isMobile ? 150 : 40;
    const speedIndexMs = isMobile ? 2600 : 1400;
    const ttfbMs = isMobile ? 420 : 210;

    const labMetrics: LabPerformanceMetrics = {
      performanceScore,
      lcp: {
        name: "lcp",
        label: "Largest Contentful Paint",
        value: lcpMs,
        unit: "ms",
        rating: ratePerformanceMetric("lcp", lcpMs),
        description: "Measures when the largest content element was rendered.",
      },
      cls: {
        name: "cls",
        label: "Cumulative Layout Shift",
        value: clsVal,
        unit: "unitless",
        rating: ratePerformanceMetric("cls", clsVal),
        description: "Measures visual stability and unexpected layout shifts.",
      },
      fcp: {
        name: "fcp",
        label: "First Contentful Paint",
        value: fcpMs,
        unit: "ms",
        rating: ratePerformanceMetric("fcp", fcpMs),
        description: "Measures time until browser renders first DOM element.",
      },
      tbt: {
        name: "tbt",
        label: "Total Blocking Time",
        value: tbtMs,
        unit: "ms",
        rating: ratePerformanceMetric("tbt", tbtMs),
        description: "Measures main thread blocking (lab responsiveness proxy).",
      },
      speedIndex: {
        name: "speedIndex",
        label: "Speed Index",
        value: speedIndexMs,
        unit: "ms",
        rating: ratePerformanceMetric("speedIndex", speedIndexMs),
        description: "Measures visual progression speed.",
      },
      ttfb: {
        name: "ttfb",
        label: "Time to First Byte",
        value: ttfbMs,
        unit: "ms",
        rating: ratePerformanceMetric("ttfb", ttfbMs),
        description: "Measures initial server response latency.",
      },
    };

    let fieldMetrics: FieldPerformanceMetrics | null = null;
    if (this.options.hasFieldData) {
      const inpMs = isMobile ? 120 : 60;
      const fieldLcpMs = isMobile ? 2100 : 1100;
      const fieldCls = isMobile ? 0.05 : 0.02;
      const fieldFcpMs = isMobile ? 1300 : 750;

      fieldMetrics = {
        hasFieldData: true,
        collectionPeriod: "Previous 28 days",
        inp: {
          name: "inp",
          label: "Interaction to Next Paint",
          value: inpMs,
          unit: "ms",
          rating: ratePerformanceMetric("inp", inpMs),
          description: "75th percentile real-user input responsiveness (CruX).",
        },
        lcp: {
          name: "lcp",
          label: "Largest Contentful Paint",
          value: fieldLcpMs,
          unit: "ms",
          rating: ratePerformanceMetric("lcp", fieldLcpMs),
          description: "75th percentile real-user LCP (CruX).",
        },
        cls: {
          name: "cls",
          label: "Cumulative Layout Shift",
          value: fieldCls,
          unit: "unitless",
          rating: ratePerformanceMetric("cls", fieldCls),
          description: "75th percentile real-user CLS (CruX).",
        },
        fcp: {
          name: "fcp",
          label: "First Contentful Paint",
          value: fieldFcpMs,
          unit: "ms",
          rating: ratePerformanceMetric("fcp", fieldFcpMs),
          description: "75th percentile real-user FCP (CruX).",
        },
      };
    } else {
      fieldMetrics = {
        hasFieldData: false,
        collectionPeriod: null,
        inp: null,
        lcp: null,
        cls: null,
        fcp: null,
      };
    }

    const opportunities: PerformanceOpportunity[] = [
      {
        id: "unused-javascript",
        title: "Reduce unused JavaScript",
        description: "Reduce unused JavaScript and defer loading scripts until required.",
        estimatedSavingsMs: isMobile ? 250 : 80,
        estimatedSavingsBytes: 45000,
        score: 0.5,
      },
      {
        id: "modern-image-formats",
        title: "Serve images in modern formats",
        description: "Image formats like WebP often provide better compression.",
        estimatedSavingsMs: isMobile ? 180 : 50,
        estimatedSavingsBytes: 85000,
        score: 0.6,
      },
    ];

    return {
      strategy,
      status: "completed",
      performanceScore,
      labMetrics,
      fieldMetrics,
      opportunities,
      rawLighthouseVersion: "12.0.0",
    };
  }

  async auditBoth(
    url: string,
    options: Omit<PerformanceAuditRequest, "url" | "strategy"> = {}
  ): Promise<DualPerformanceAuditResult> {
    const startTime = Date.now();
    const [mobile, desktop] = await Promise.all([
      this.audit({ url, strategy: "mobile", ...options }),
      this.audit({ url, strategy: "desktop", ...options }),
    ]);

    return {
      mobile,
      desktop,
      durationMs: Date.now() - startTime,
    };
  }
}
