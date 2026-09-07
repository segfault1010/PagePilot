import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GooglePageSpeedProvider,
  MockPerformanceProvider,
} from "../src/performance/index.js";

describe("Performance Providers (Task 6.4)", () => {
  describe("GooglePageSpeedProvider", () => {
    let provider: GooglePageSpeedProvider;
    const originalFetch = globalThis.fetch;

    beforeEach(() => {
      provider = new GooglePageSpeedProvider({ apiKey: "test-api-key" });
    });

    afterEach(() => {
      globalThis.fetch = originalFetch;
      vi.restoreAllMocks();
    });

    it("rejects SSRF-blocked target URLs before calling the API", async () => {
      const result = await provider.audit({
        url: "http://127.0.0.1:8080/dashboard",
        strategy: "mobile",
      });

      expect(result.status).toBe("failed");
      expect(result.errorMessage).toContain("Security policy rejected target URL");
      expect(result.performanceScore).toBeNull();
    });

    it("rejects loopback and private IPs via DNS resolution", async () => {
      const mockDns = vi.fn().mockResolvedValue([{ address: "192.168.1.1", family: 4 }]);
      const result = await provider.audit({
        url: "https://internal.local",
        strategy: "desktop",
        dnsResolver: mockDns,
      });

      expect(result.status).toBe("failed");
      expect(result.errorMessage).toContain("Security policy rejected target URL");
    });

    it("parses valid PageSpeed Insights response with both lab and CruX field metrics", async () => {
      const mockPsiResponse = {
        lighthouseResult: {
          lighthouseVersion: "12.2.0",
          categories: {
            performance: { score: 0.88 },
          },
          audits: {
            "largest-contentful-paint": { numericValue: 2450.5 },
            "cumulative-layout-shift": { numericValue: 0.042 },
            "first-contentful-paint": { numericValue: 1200 },
            "total-blocking-time": { numericValue: 180 },
            "speed-index": { numericValue: 2800 },
            "server-response-time": { numericValue: 350 },
            "unused-javascript": {
              score: 0.4,
              title: "Reduce unused JavaScript",
              description: "Reduce unused JavaScript [Learn more](https://web.dev/unused-js).",
              details: { type: "opportunity", overallSavingsMs: 400, overallSavingsBytes: 50000 },
            },
            "modern-image-formats": {
              score: 0.6,
              title: "Serve images in modern formats",
              description: "Serve WebP and AVIF images.",
              details: { type: "opportunity", overallSavingsMs: 250, overallSavingsBytes: 80000 },
            },
          },
        },
        loadingExperience: {
          metrics: {
            INTERACTION_TO_NEXT_PAINT: { percentile: 140, category: "FAST" },
            LARGEST_CONTENTFUL_PAINT_MS: { percentile: 2200, category: "FAST" },
            CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 5, category: "FAST" },
            FIRST_CONTENTFUL_PAINT_MS: { percentile: 1100, category: "FAST" },
            EXPERIMENTAL_TIME_TO_FIRST_BYTE: { percentile: 400, category: "FAST" },
          },
        },
      };

      const mockDns = vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockPsiResponse,
      } as any);

      const result = await provider.audit({
        url: "https://example.com",
        strategy: "mobile",
        dnsResolver: mockDns,
      });

      expect(result.status).toBe("completed");
      expect(result.strategy).toBe("mobile");
      expect(result.performanceScore).toBe(88);

      // Lab metrics verification
      expect(result.labMetrics.lcp.value).toBe(2451);
      expect(result.labMetrics.lcp.rating).toBe("good");
      expect(result.labMetrics.cls.value).toBe(0.042);
      expect(result.labMetrics.cls.rating).toBe("good");
      expect(result.labMetrics.tbt.value).toBe(180);
      expect(result.labMetrics.tbt.rating).toBe("good");

      // CruX field data verification (INP is present from field)
      expect(result.fieldMetrics?.hasFieldData).toBe(true);
      expect(result.fieldMetrics?.inp?.value).toBe(140);
      expect(result.fieldMetrics?.inp?.rating).toBe("good");
      expect(result.fieldMetrics?.cls?.value).toBe(0.05);

      // Opportunities verification (sorted descending by estimated savings)
      expect(result.opportunities).toHaveLength(2);
      expect(result.opportunities[0].id).toBe("unused-javascript");
      expect(result.opportunities[0].estimatedSavingsMs).toBe(400);
      expect(result.opportunities[1].id).toBe("modern-image-formats");
    });

    it("handles missing CruX field data gracefully (low-traffic URL)", async () => {
      const mockPsiResponseNoCrux = {
        lighthouseResult: {
          lighthouseVersion: "12.2.0",
          categories: {
            performance: { score: 0.95 },
          },
          audits: {
            "largest-contentful-paint": { numericValue: 1200 },
            "cumulative-layout-shift": { numericValue: 0.01 },
            "first-contentful-paint": { numericValue: 800 },
            "total-blocking-time": { numericValue: 40 },
            "speed-index": { numericValue: 1100 },
          },
        },
        loadingExperience: {
          // No metrics property
        },
      };

      const mockDns = vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockPsiResponseNoCrux,
      } as any);

      const result = await provider.audit({
        url: "https://example.com/new-landing-page",
        strategy: "desktop",
        dnsResolver: mockDns,
      });

      expect(result.status).toBe("completed");
      expect(result.performanceScore).toBe(95);
      expect(result.labMetrics.lcp.value).toBe(1200);

      // Field metrics must be explicitly null with hasFieldData = false
      expect(result.fieldMetrics?.hasFieldData).toBe(false);
      expect(result.fieldMetrics?.inp).toBeNull();
      expect(result.fieldMetrics?.lcp).toBeNull();
    });

    it("retries once on transient 429 or 503 errors and succeeds on subsequent attempt", async () => {
      const mockDns = vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);

      let callCount = 0;
      globalThis.fetch = vi.fn().mockImplementation(async () => {
        callCount++;
        if (callCount === 1) {
          return {
            ok: false,
            status: 429,
            text: async () => "Rate limit exceeded",
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            lighthouseResult: {
              categories: { performance: { score: 0.8 } },
              audits: {
                "largest-contentful-paint": { numericValue: 2000 },
                "cumulative-layout-shift": { numericValue: 0.05 },
                "first-contentful-paint": { numericValue: 1000 },
                "total-blocking-time": { numericValue: 100 },
                "speed-index": { numericValue: 1500 },
              },
            },
          }),
        };
      });

      const result = await provider.audit({
        url: "https://example.com",
        strategy: "mobile",
        dnsResolver: mockDns,
      });

      expect(callCount).toBe(2);
      expect(result.status).toBe("completed");
      expect(result.performanceScore).toBe(80);
    });

    it("handles permanent API failures gracefully without throwing", async () => {
      const mockDns = vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ error: { message: "Invalid URL argument" } }),
      });

      const result = await provider.audit({
        url: "https://example.com",
        strategy: "mobile",
        dnsResolver: mockDns,
      });

      expect(result.status).toBe("failed");
      expect(result.errorMessage).toContain("Invalid URL argument");
      expect(result.performanceScore).toBeNull();
    });

    it("handles malformed JSON payloads gracefully", async () => {
      const mockDns = vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ unexpectedStructure: true }),
      });

      const result = await provider.audit({
        url: "https://example.com",
        strategy: "mobile",
        dnsResolver: mockDns,
      });

      expect(result.status).toBe("failed");
      expect(result.errorMessage).toContain("missing lighthouseResult");
    });
  });

  describe("MockPerformanceProvider", () => {
    it("returns deterministic mobile and desktop audits", async () => {
      const mockProvider = new MockPerformanceProvider({
        mobileScore: 85,
        desktopScore: 94,
        hasFieldData: true,
      });

      const dual = await mockProvider.auditBoth("https://example.com");

      expect(dual.mobile.strategy).toBe("mobile");
      expect(dual.mobile.performanceScore).toBe(85);
      expect(dual.mobile.fieldMetrics?.inp?.value).toBe(120);

      expect(dual.desktop.strategy).toBe("desktop");
      expect(dual.desktop.performanceScore).toBe(94);
      expect(dual.desktop.fieldMetrics?.inp?.value).toBe(60);
    });

    it("simulates failed audits when configured", async () => {
      const failingMock = new MockPerformanceProvider({
        simulateFailure: "mobile",
        errorMessage: "Simulated quota reached",
      });

      const mobileResult = await failingMock.audit({
        url: "https://example.com",
        strategy: "mobile",
      });
      const desktopResult = await failingMock.audit({
        url: "https://example.com",
        strategy: "desktop",
      });

      expect(mobileResult.status).toBe("failed");
      expect(mobileResult.errorMessage).toBe("Simulated quota reached");
      expect(mobileResult.performanceScore).toBeNull();

      expect(desktopResult.status).toBe("completed");
      expect(desktopResult.performanceScore).toBe(95);
    });
  });
});
