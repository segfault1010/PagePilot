import {
  ratePerformanceMetric,
  type FieldPerformanceMetrics,
  type LabPerformanceMetrics,
  type PerformanceOpportunity,
  type PerformanceStrategy,
} from "@pagepilot/contracts";
import { validateTargetUrl } from "../browser/browser-security.js";
import type {
  DualPerformanceAuditResult,
  PerformanceAuditProvider,
  PerformanceAuditRequest,
  PerformanceAuditResult,
} from "./performance-types.js";

const DEFAULT_TIMEOUT_MS = 30_000;
const PSI_ENDPOINT = "https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed";

export class GooglePageSpeedProvider implements PerformanceAuditProvider {
  private defaultApiKey?: string;

  constructor(options: { apiKey?: string } = {}) {
    this.defaultApiKey =
      options.apiKey ||
      process.env.PAGESPEED_API_KEY ||
      process.env.GOOGLE_PAGESPEED_API_KEY;
  }

  async audit(request: PerformanceAuditRequest): Promise<PerformanceAuditResult> {
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const strategy = request.strategy;

    // 1. Validate target URL and resolve DNS before making external requests
    const validation = await validateTargetUrl(request.url, request.dnsResolver);
    if (!validation.valid) {
      return this.buildFailedResult(
        strategy,
        `Security policy rejected target URL: ${validation.error}`
      );
    }

    const targetUrl = validation.normalizedUrl ?? request.url;
    const apiKey = request.apiKey || this.defaultApiKey;

    // 2. Query PageSpeed Insights API with transient retry for 429/503
    let attempt = 0;
    const maxAttempts = 2;
    let lastError: Error | null = null;

    while (attempt < maxAttempts) {
      attempt++;
      try {
        const queryUrl = new URL(PSI_ENDPOINT);
        queryUrl.searchParams.set("url", targetUrl);
        queryUrl.searchParams.set("strategy", strategy);
        queryUrl.searchParams.set("category", "performance");
        if (apiKey) {
          queryUrl.searchParams.set("key", apiKey);
        }

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

        let response: Response;
        try {
          response = await fetch(queryUrl.toString(), {
            method: "GET",
            headers: {
              Accept: "application/json",
            },
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timeoutId);
        }

        if (response.status === 429 || response.status === 503) {
          if (attempt < maxAttempts) {
            // Wait 1.5s before retry
            await new Promise((resolve) => setTimeout(resolve, 1500));
            continue;
          }
          return this.buildFailedResult(
            strategy,
            `PageSpeed Insights API returned status ${response.status} (Rate limited or service unavailable).`
          );
        }

        if (!response.ok) {
          const errorText = await response.text().catch(() => "");
          let parsedError = "";
          try {
            const errJson = JSON.parse(errorText);
            parsedError = errJson.error?.message || errJson.message || "";
          } catch {
            parsedError = errorText.slice(0, 200);
          }
          return this.buildFailedResult(
            strategy,
            `PageSpeed Insights API request failed with status ${response.status}: ${parsedError || "Unknown error"}`
          );
        }

        const data = await response.json();
        return this.parsePsiResponse(strategy, data);
      } catch (err: any) {
        lastError = err;
        if (err.name === "AbortError") {
          return this.buildFailedResult(
            strategy,
            `PageSpeed Insights audit timed out after ${timeoutMs}ms.`
          );
        }
        if (attempt < maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          continue;
        }
      }
    }

    return this.buildFailedResult(
      strategy,
      `PageSpeed Insights audit failed: ${lastError?.message || "Network error"}`
    );
  }

  async auditBoth(
    url: string,
    options: Omit<PerformanceAuditRequest, "url" | "strategy"> = {}
  ): Promise<DualPerformanceAuditResult> {
    const startTime = Date.now();

    // Run mobile and desktop audits in parallel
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

  /**
   * Parses the raw PageSpeed Insights JSON response into contract-validated metrics.
   */
  parsePsiResponse(strategy: PerformanceStrategy, data: any): PerformanceAuditResult {
    const lhr = data?.lighthouseResult;
    if (!lhr) {
      return this.buildFailedResult(
        strategy,
        "Malformed PageSpeed Insights response: missing lighthouseResult."
      );
    }

    // 1. Overall Performance Score (0-100)
    const rawScore = lhr.categories?.performance?.score;
    const performanceScore =
      typeof rawScore === "number" ? Math.round(rawScore * 100) : null;

    // 2. Extract Synthetic Lab Metrics
    const audits = lhr.audits || {};

    const rawLcp = audits["largest-contentful-paint"]?.numericValue;
    const lcpMs = typeof rawLcp === "number" ? Math.round(rawLcp) : null;

    const rawCls = audits["cumulative-layout-shift"]?.numericValue;
    const clsVal = typeof rawCls === "number" ? Number(rawCls.toFixed(3)) : null;

    const rawFcp = audits["first-contentful-paint"]?.numericValue;
    const fcpMs = typeof rawFcp === "number" ? Math.round(rawFcp) : null;

    const rawTbt = audits["total-blocking-time"]?.numericValue;
    const tbtMs = typeof rawTbt === "number" ? Math.round(rawTbt) : null;

    const rawSi = audits["speed-index"]?.numericValue;
    const speedIndexMs = typeof rawSi === "number" ? Math.round(rawSi) : null;

    const rawTtfb = audits["server-response-time"]?.numericValue;
    const ttfbMs = typeof rawTtfb === "number" ? Math.round(rawTtfb) : null;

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
        description: "Measures main thread blocking between FCP and interactive (lab responsiveness proxy).",
      },
      speedIndex: {
        name: "speedIndex",
        label: "Speed Index",
        value: speedIndexMs,
        unit: "ms",
        rating: ratePerformanceMetric("speedIndex", speedIndexMs),
        description: "Measures how quickly page contents are visually populated.",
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

    // 3. Extract Real-User Field Data from CruX (loadingExperience)
    const crux = data.loadingExperience || data.originLoadingExperience;
    const cruxMetrics = crux?.metrics;
    let fieldMetrics: FieldPerformanceMetrics | null = null;

    if (cruxMetrics && Object.keys(cruxMetrics).length > 0) {
      // INP - Interaction to Next Paint
      const rawInp = cruxMetrics["INTERACTION_TO_NEXT_PAINT"]?.percentile;
      const inpVal = typeof rawInp === "number" ? Math.round(rawInp) : null;

      // LCP Field
      const rawFieldLcp = cruxMetrics["LARGEST_CONTENTFUL_PAINT_MS"]?.percentile;
      const fieldLcpVal = typeof rawFieldLcp === "number" ? Math.round(rawFieldLcp) : null;

      // CLS Field (Note: CruX reports CLS score multiplied by 100)
      const rawFieldCls = cruxMetrics["CUMULATIVE_LAYOUT_SHIFT_SCORE"]?.percentile;
      const fieldClsVal =
        typeof rawFieldCls === "number"
          ? Number((rawFieldCls / 100).toFixed(3))
          : null;

      // FCP Field
      const rawFieldFcp = cruxMetrics["FIRST_CONTENTFUL_PAINT_MS"]?.percentile;
      const fieldFcpVal = typeof rawFieldFcp === "number" ? Math.round(rawFieldFcp) : null;

      // TTFB Field
      const rawFieldTtfb = cruxMetrics["EXPERIMENTAL_TIME_TO_FIRST_BYTE"]?.percentile;
      const fieldTtfbVal = typeof rawFieldTtfb === "number" ? Math.round(rawFieldTtfb) : null;

      fieldMetrics = {
        hasFieldData: true,
        collectionPeriod: "Previous 28 days",
        inp:
          inpVal !== null
            ? {
                name: "inp",
                label: "Interaction to Next Paint",
                value: inpVal,
                unit: "ms",
                rating: ratePerformanceMetric("inp", inpVal),
                description: "75th percentile real-user input responsiveness over previous 28 days.",
              }
            : null,
        lcp:
          fieldLcpVal !== null
            ? {
                name: "lcp",
                label: "Largest Contentful Paint",
                value: fieldLcpVal,
                unit: "ms",
                rating: ratePerformanceMetric("lcp", fieldLcpVal),
                description: "75th percentile real-user LCP over previous 28 days.",
              }
            : null,
        cls:
          fieldClsVal !== null
            ? {
                name: "cls",
                label: "Cumulative Layout Shift",
                value: fieldClsVal,
                unit: "unitless",
                rating: ratePerformanceMetric("cls", fieldClsVal),
                description: "75th percentile real-user CLS over previous 28 days.",
              }
            : null,
        fcp:
          fieldFcpVal !== null
            ? {
                name: "fcp",
                label: "First Contentful Paint",
                value: fieldFcpVal,
                unit: "ms",
                rating: ratePerformanceMetric("fcp", fieldFcpVal),
                description: "75th percentile real-user FCP over previous 28 days.",
              }
            : null,
        ttfb:
          fieldTtfbVal !== null
            ? {
                name: "ttfb",
                label: "Time to First Byte",
                value: fieldTtfbVal,
                unit: "ms",
                rating: ratePerformanceMetric("ttfb", fieldTtfbVal),
                description: "75th percentile real-user TTFB over previous 28 days.",
              }
            : null,
      };
    } else {
      fieldMetrics = {
        hasFieldData: false,
        collectionPeriod: null,
        inp: null,
        lcp: null,
        cls: null,
        fcp: null,
        ttfb: null,
      };
    }

    // 4. Extract Top 5 Performance Opportunities
    const opportunities: PerformanceOpportunity[] = [];
    for (const [key, audit] of Object.entries<any>(audits)) {
      if (
        audit &&
        typeof audit.score === "number" &&
        audit.score < 0.9 &&
        (audit.details?.type === "opportunity" ||
          (audit.details?.overallSavingsMs ?? 0) > 0 ||
          (audit.details?.overallSavingsBytes ?? 0) > 0)
      ) {
        opportunities.push({
          id: key,
          title: audit.title || key,
          description: (audit.description || "").replace(/\[.*?\]\(.*?\)/g, "").trim(),
          estimatedSavingsMs:
            typeof audit.details?.overallSavingsMs === "number"
              ? Math.round(audit.details.overallSavingsMs)
              : null,
          estimatedSavingsBytes:
            typeof audit.details?.overallSavingsBytes === "number"
              ? Math.round(audit.details.overallSavingsBytes)
              : null,
          score: audit.score,
        });
      }
    }

    // Sort opportunities by estimated ms savings descending
    opportunities.sort(
      (a, b) => (b.estimatedSavingsMs ?? 0) - (a.estimatedSavingsMs ?? 0)
    );

    return {
      strategy,
      status: "completed",
      performanceScore,
      labMetrics,
      fieldMetrics,
      opportunities: opportunities.slice(0, 5),
      rawLighthouseVersion: lhr.lighthouseVersion,
    };
  }

  private buildFailedResult(
    strategy: PerformanceStrategy,
    errorMessage: string
  ): PerformanceAuditResult {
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
      errorMessage,
    };
  }
}
