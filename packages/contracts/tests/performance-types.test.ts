import { describe, expect, it } from "vitest";
import {
  PERFORMANCE_PROVENANCE_LABEL,
  PERFORMANCE_SCHEMA_VERSION,
  auditPerformanceResponseSchema,
  labPerformanceMetricsSchema,
  fieldPerformanceMetricsSchema,
  pagePerformanceResultSchema,
  ratePerformanceMetric,
} from "../src/performance-types.js";

describe("Performance Contracts & Schemas", () => {
  describe("ratePerformanceMetric", () => {
    it("rates LCP boundaries accurately", () => {
      expect(ratePerformanceMetric("lcp", 1200)).toBe("good");
      expect(ratePerformanceMetric("lcp", 2500)).toBe("good");
      expect(ratePerformanceMetric("lcp", 2501)).toBe("needs_improvement");
      expect(ratePerformanceMetric("lcp", 4000)).toBe("needs_improvement");
      expect(ratePerformanceMetric("lcp", 4001)).toBe("poor");
      expect(ratePerformanceMetric("lcp", 7500)).toBe("poor");
    });

    it("rates CLS boundaries accurately", () => {
      expect(ratePerformanceMetric("cls", 0.05)).toBe("good");
      expect(ratePerformanceMetric("cls", 0.1)).toBe("good");
      expect(ratePerformanceMetric("cls", 0.101)).toBe("needs_improvement");
      expect(ratePerformanceMetric("cls", 0.25)).toBe("needs_improvement");
      expect(ratePerformanceMetric("cls", 0.251)).toBe("poor");
    });

    it("rates INP boundaries accurately (field data)", () => {
      expect(ratePerformanceMetric("inp", 80)).toBe("good");
      expect(ratePerformanceMetric("inp", 200)).toBe("good");
      expect(ratePerformanceMetric("inp", 201)).toBe("needs_improvement");
      expect(ratePerformanceMetric("inp", 500)).toBe("needs_improvement");
      expect(ratePerformanceMetric("inp", 501)).toBe("poor");
    });

    it("rates FCP and TBT boundaries accurately", () => {
      expect(ratePerformanceMetric("fcp", 1500)).toBe("good");
      expect(ratePerformanceMetric("fcp", 1800)).toBe("good");
      expect(ratePerformanceMetric("fcp", 2200)).toBe("needs_improvement");
      expect(ratePerformanceMetric("fcp", 3500)).toBe("poor");

      expect(ratePerformanceMetric("tbt", 100)).toBe("good");
      expect(ratePerformanceMetric("tbt", 200)).toBe("good");
      expect(ratePerformanceMetric("tbt", 350)).toBe("needs_improvement");
      expect(ratePerformanceMetric("tbt", 700)).toBe("poor");
    });

    it("rates TTFB and Speed Index boundaries accurately", () => {
      expect(ratePerformanceMetric("ttfb", 500)).toBe("good");
      expect(ratePerformanceMetric("ttfb", 800)).toBe("good");
      expect(ratePerformanceMetric("ttfb", 1200)).toBe("needs_improvement");
      expect(ratePerformanceMetric("ttfb", 2000)).toBe("poor");

      expect(ratePerformanceMetric("speedIndex", 2500)).toBe("good");
      expect(ratePerformanceMetric("speedIndex", 3400)).toBe("good");
      expect(ratePerformanceMetric("speedIndex", 4500)).toBe("needs_improvement");
      expect(ratePerformanceMetric("speedIndex", 6000)).toBe("poor");
    });

    it("rates overall Lighthouse performance score (0-100)", () => {
      expect(ratePerformanceMetric("performanceScore", 95)).toBe("good");
      expect(ratePerformanceMetric("performanceScore", 90)).toBe("good");
      expect(ratePerformanceMetric("performanceScore", 89)).toBe("needs_improvement");
      expect(ratePerformanceMetric("performanceScore", 50)).toBe("needs_improvement");
      expect(ratePerformanceMetric("performanceScore", 49)).toBe("poor");
      expect(ratePerformanceMetric("performanceScore", 20)).toBe("poor");
    });

    it("returns 'unavailable' for null, undefined, or NaN values", () => {
      expect(ratePerformanceMetric("inp", null)).toBe("unavailable");
      expect(ratePerformanceMetric("lcp", undefined)).toBe("unavailable");
      expect(ratePerformanceMetric("cls", Number.NaN)).toBe("unavailable");
    });
  });

  describe("Schemas Validation", () => {
    const validLabMetrics = {
      performanceScore: 88,
      lcp: {
        name: "lcp",
        label: "Largest Contentful Paint",
        value: 2200,
        unit: "ms" as const,
        rating: "good" as const,
      },
      cls: {
        name: "cls",
        label: "Cumulative Layout Shift",
        value: 0.045,
        unit: "unitless" as const,
        rating: "good" as const,
      },
      fcp: {
        name: "fcp",
        label: "First Contentful Paint",
        value: 1200,
        unit: "ms" as const,
        rating: "good" as const,
      },
      tbt: {
        name: "tbt",
        label: "Total Blocking Time",
        value: 140,
        unit: "ms" as const,
        rating: "good" as const,
      },
      speedIndex: {
        name: "speedIndex",
        label: "Speed Index",
        value: 2800,
        unit: "ms" as const,
        rating: "good" as const,
      },
      ttfb: {
        name: "ttfb",
        label: "Time to First Byte",
        value: 450,
        unit: "ms" as const,
        rating: "good" as const,
      },
    };

    it("validates valid lab metrics schema", () => {
      const parsed = labPerformanceMetricsSchema.parse(validLabMetrics);
      expect(parsed.performanceScore).toBe(88);
      expect(parsed.lcp.value).toBe(2200);
      expect(parsed.cls.value).toBe(0.045);
    });

    it("validates field metrics with CruX data", () => {
      const fieldData = {
        hasFieldData: true,
        collectionPeriod: "Previous 28 days",
        inp: {
          name: "inp",
          label: "Interaction to Next Paint",
          value: 160,
          unit: "ms" as const,
          rating: "good" as const,
        },
        lcp: {
          name: "lcp",
          label: "Largest Contentful Paint",
          value: 2400,
          unit: "ms" as const,
          rating: "good" as const,
        },
        cls: {
          name: "cls",
          label: "Cumulative Layout Shift",
          value: 0.08,
          unit: "unitless" as const,
          rating: "good" as const,
        },
        fcp: {
          name: "fcp",
          label: "First Contentful Paint",
          value: 1400,
          unit: "ms" as const,
          rating: "good" as const,
        },
      };

      const parsed = fieldPerformanceMetricsSchema.parse(fieldData);
      expect(parsed.hasFieldData).toBe(true);
      expect(parsed.inp?.value).toBe(160);
      expect(parsed.inp?.rating).toBe("good");
    });

    it("validates field metrics when CruX data is unavailable", () => {
      const fieldData = {
        hasFieldData: false,
        inp: null,
        lcp: null,
        cls: null,
        fcp: null,
      };

      const parsed = fieldPerformanceMetricsSchema.parse(fieldData);
      expect(parsed.hasFieldData).toBe(false);
      expect(parsed.inp).toBeNull();
    });

    it("validates pagePerformanceResultSchema and rejects invalid scores", () => {
      const validResult = {
        auditRunId: "550e8400-e29b-41d4-a716-446655440000",
        strategy: "mobile",
        status: "completed",
        performanceScore: 92,
        labMetrics: validLabMetrics,
        fieldMetrics: null,
        opportunities: [
          {
            id: "unused-javascript",
            title: "Reduce unused JavaScript",
            description: "Reduce unused JavaScript and defer loading scripts until required.",
            estimatedSavingsMs: 350,
            estimatedSavingsBytes: 45000,
            score: 0.4,
          },
        ],
        provenance: PERFORMANCE_PROVENANCE_LABEL,
        schemaVersion: PERFORMANCE_SCHEMA_VERSION,
      };

      const parsed = pagePerformanceResultSchema.parse(validResult);
      expect(parsed.strategy).toBe("mobile");
      expect(parsed.performanceScore).toBe(92);
      expect(parsed.opportunities).toHaveLength(1);

      // Score > 100 should fail
      expect(() =>
        pagePerformanceResultSchema.parse({
          ...validResult,
          performanceScore: 110,
        })
      ).toThrow();

      // Score < 0 should fail
      expect(() =>
        pagePerformanceResultSchema.parse({
          ...validResult,
          performanceScore: -5,
        })
      ).toThrow();
    });

    it("validates auditPerformanceResponseSchema", () => {
      const response = {
        auditRunId: "550e8400-e29b-41d4-a716-446655440000",
        monitoredPageId: "660e8400-e29b-41d4-a716-446655440000",
        targetUrl: "https://example.com",
        mobile: {
          auditRunId: "550e8400-e29b-41d4-a716-446655440000",
          strategy: "mobile",
          status: "completed",
          performanceScore: 85,
          labMetrics: validLabMetrics,
          fieldMetrics: null,
          opportunities: [],
          provenance: PERFORMANCE_PROVENANCE_LABEL,
          provider: "google_pagespeed_insights",
          schemaVersion: PERFORMANCE_SCHEMA_VERSION,
        },
        desktop: null,
        provenance: PERFORMANCE_PROVENANCE_LABEL,
      };

      const parsed = auditPerformanceResponseSchema.parse(response);
      expect(parsed.mobile?.performanceScore).toBe(85);
      expect(parsed.desktop).toBeNull();
      expect(parsed.provenance).toBe(PERFORMANCE_PROVENANCE_LABEL);
    });
  });
});
