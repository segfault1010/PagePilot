import { describe, expect, it } from "vitest";
import {
  ACCESSIBILITY_IMPACTS,
  ACCESSIBILITY_PROVENANCE_LABEL,
  ACCESSIBILITY_PROVIDER_NAME,
  ACCESSIBILITY_SCHEMA_VERSION,
  ACCESSIBILITY_STATUSES,
  ACCESSIBILITY_STRATEGIES,
  MAX_FAILURE_SUMMARY_LENGTH,
  MAX_NODES_PER_VIOLATION,
  MAX_NODE_HTML_LENGTH,
  accessibilityImpactSchema,
  accessibilityNodeSchema,
  accessibilityStatusSchema,
  accessibilityStrategySchema,
  accessibilityViolationSchema,
  auditAccessibilityResponseSchema,
  extractSelectorsFromNodes,
  normalizeAxeImpact,
  pageAccessibilityResultSchema,
  sanitizeAndTruncateNodeHtml,
  truncateFailureSummary,
} from "../src/accessibility-types.js";

describe("Milestone 6 — Task 6.5: Accessibility Contracts & Normalization", () => {
  describe("Constants & Enums", () => {
    it("defines the expected version, provenance, and provider constants", () => {
      expect(ACCESSIBILITY_SCHEMA_VERSION).toBe("1.0.0");
      expect(ACCESSIBILITY_PROVENANCE_LABEL).toBe(
        "AUTOMATED ACCESSIBILITY EVIDENCE"
      );
      expect(ACCESSIBILITY_PROVIDER_NAME).toBe("axe-core");
      expect(MAX_NODE_HTML_LENGTH).toBe(500);
      expect(MAX_FAILURE_SUMMARY_LENGTH).toBe(1000);
      expect(MAX_NODES_PER_VIOLATION).toBe(10);
    });

    it("validates strategies", () => {
      expect(ACCESSIBILITY_STRATEGIES).toEqual(["mobile", "desktop"]);
      expect(accessibilityStrategySchema.parse("mobile")).toBe("mobile");
      expect(accessibilityStrategySchema.parse("desktop")).toBe("desktop");
      expect(() => accessibilityStrategySchema.parse("tablet")).toThrow();
    });

    it("validates statuses", () => {
      expect(ACCESSIBILITY_STATUSES).toEqual([
        "completed",
        "failed",
        "unavailable",
      ]);
      expect(accessibilityStatusSchema.parse("completed")).toBe("completed");
      expect(() => accessibilityStatusSchema.parse("in_progress")).toThrow();
    });

    it("validates closed impact ratings", () => {
      expect(ACCESSIBILITY_IMPACTS).toEqual([
        "critical",
        "serious",
        "moderate",
        "minor",
        "unknown",
      ]);
      for (const impact of ACCESSIBILITY_IMPACTS) {
        expect(accessibilityImpactSchema.parse(impact)).toBe(impact);
      }
      expect(() => accessibilityImpactSchema.parse("severe")).toThrow();
    });
  });

  describe("normalizeAxeImpact", () => {
    it("normalizes standard axe impact strings", () => {
      expect(normalizeAxeImpact("critical")).toBe("critical");
      expect(normalizeAxeImpact("serious")).toBe("serious");
      expect(normalizeAxeImpact("moderate")).toBe("moderate");
      expect(normalizeAxeImpact("minor")).toBe("minor");
    });

    it("handles casing and leading/trailing whitespace", () => {
      expect(normalizeAxeImpact("  CRITICAL  ")).toBe("critical");
      expect(normalizeAxeImpact("Moderate ")).toBe("moderate");
    });

    it("explicitly maps null, undefined, or unknown strings to 'unknown'", () => {
      expect(normalizeAxeImpact(null)).toBe("unknown");
      expect(normalizeAxeImpact(undefined)).toBe("unknown");
      expect(normalizeAxeImpact("")).toBe("unknown");
      expect(normalizeAxeImpact("non-standard-impact")).toBe("unknown");
      expect(normalizeAxeImpact("severe")).toBe("unknown");
    });
  });

  describe("sanitizeAndTruncateNodeHtml", () => {
    it("returns empty string for null or undefined", () => {
      expect(sanitizeAndTruncateNodeHtml(null)).toBe("");
      expect(sanitizeAndTruncateNodeHtml(undefined)).toBe("");
    });

    it("strips script tags from html snippets", () => {
      const dirty =
        '<div class="btn"><script>alert("xss")</script><button>Click</button></div>';
      const clean = sanitizeAndTruncateNodeHtml(dirty);
      expect(clean).not.toContain("<script>");
      expect(clean).not.toContain('alert("xss")');
      expect(clean).toContain("<button>Click</button>");
    });

    it("truncates oversized html to MAX_NODE_HTML_LENGTH (500 chars) with ellipsis", () => {
      const hugeHtml = `<div data-test="${"x".repeat(600)}">Large content</div>`;
      const truncated = sanitizeAndTruncateNodeHtml(hugeHtml);
      expect(truncated.length).toBe(MAX_NODE_HTML_LENGTH + 3); // 500 + '...'
      expect(truncated.endsWith("...")).toBe(true);
    });

    it("preserves snippets within bounds without truncation", () => {
      const normal = '<button class="primary" id="cta">Submit Form</button>';
      expect(sanitizeAndTruncateNodeHtml(normal)).toBe(normal);
    });
  });

  describe("truncateFailureSummary", () => {
    it("returns undefined for null or undefined", () => {
      expect(truncateFailureSummary(null)).toBeUndefined();
      expect(truncateFailureSummary(undefined)).toBeUndefined();
    });

    it("truncates summaries exceeding MAX_FAILURE_SUMMARY_LENGTH (1000 chars)", () => {
      const hugeSummary = "Fix any of the following: " + "a".repeat(1200);
      const truncated = truncateFailureSummary(hugeSummary);
      expect(truncated).toBeDefined();
      expect(truncated!.length).toBe(MAX_FAILURE_SUMMARY_LENGTH + 3);
      expect(truncated!.endsWith("...")).toBe(true);
    });

    it("preserves standard summaries", () => {
      const normal = "Fix all of the following: Element has insufficient color contrast";
      expect(truncateFailureSummary(normal)).toBe(normal);
    });
  });

  describe("extractSelectorsFromNodes", () => {
    it("derives flat unique selector list from nodes deterministically", () => {
      const nodes = [
        {
          target: ["#main > button.submit", ".btn"],
          html: "<button class='btn'>Click</button>",
        },
        {
          target: [".btn", "input#email"],
          html: "<input id='email' />",
        },
      ];
      const selectors = extractSelectorsFromNodes(nodes);
      expect(selectors).toEqual(["#main > button.submit", ".btn", "input#email"]);
    });

    it("returns empty array for empty or null nodes", () => {
      expect(extractSelectorsFromNodes(null)).toEqual([]);
      expect(extractSelectorsFromNodes([])).toEqual([]);
    });
  });

  describe("accessibilityNodeSchema", () => {
    it("parses valid node snippet and rejects oversized html", () => {
      const node = {
        target: ["#btn"],
        html: "<button id='btn'>Test</button>",
        failureSummary: "Fix contrast",
      };
      const parsed = accessibilityNodeSchema.parse(node);
      expect(parsed.target).toEqual(["#btn"]);

      const oversized = {
        target: ["#btn"],
        html: "x".repeat(MAX_NODE_HTML_LENGTH + 20),
      };
      expect(() => accessibilityNodeSchema.parse(oversized)).toThrow();
    });
  });

  describe("accessibilityViolationSchema", () => {
    it("parses valid violation record", () => {
      const violation = {
        ruleId: "color-contrast",
        impact: "serious" as const,
        description:
          "Ensures the contrast between foreground and background colors meets WCAG 2 AA thresholds",
        help: "Elements must meet minimum color contrast ratio thresholds",
        helpUrl:
          "https://dequeuniversity.com/rules/axe/4.10/color-contrast?application=axe-core",
        nodesCount: 2,
        nodes: [
          {
            target: ["#login-btn"],
            html: "<button id='login-btn'>Sign In</button>",
            failureSummary: "Element has insufficient color contrast of 2.1:1",
          },
        ],
        tags: ["wcag2aa", "wcag143"],
      };

      const parsed = accessibilityViolationSchema.parse(violation);
      expect(parsed.ruleId).toBe("color-contrast");
      expect(parsed.impact).toBe("serious");
      expect(parsed.nodesCount).toBe(2);
      expect(parsed.nodes[0].target).toEqual(["#login-btn"]);
    });

    it("rejects invalid impact value", () => {
      const invalid = {
        ruleId: "image-alt",
        impact: "fatal",
        description: "Images must have alt attribute",
        help: "Provide alt text",
        helpUrl: "https://dequeuniversity.com/rules/axe/image-alt",
        nodesCount: 1,
      };
      expect(() => accessibilityViolationSchema.parse(invalid)).toThrow();
    });
  });

  describe("pageAccessibilityResultSchema", () => {
    it("parses completed result with default provenance and schema version", () => {
      const sample = {
        auditRunId: "550e8400-e29b-41d4-a716-446655440001",
        strategy: "mobile" as const,
        status: "completed" as const,
        violationsCount: 1,
        passesCount: 28,
        incompleteCount: 0,
        impactSummary: {
          critical: 0,
          serious: 1,
          moderate: 0,
          minor: 0,
          unknown: 0,
          total: 1,
        },
        violations: [
          {
            ruleId: "color-contrast",
            impact: "serious" as const,
            description: "Contrast issue",
            help: "Fix contrast",
            helpUrl: "https://example.com/rules/color-contrast",
            nodesCount: 1,
            nodes: [
              {
                target: ["button#submit"],
                html: "<button id='submit'>Go</button>",
              },
            ],
            tags: ["wcag2aa"],
          },
        ],
      };

      const parsed = pageAccessibilityResultSchema.parse(sample);
      expect(parsed.provenance).toBe(ACCESSIBILITY_PROVENANCE_LABEL);
      expect(parsed.provider).toBe(ACCESSIBILITY_PROVIDER_NAME);
      expect(parsed.schemaVersion).toBe(ACCESSIBILITY_SCHEMA_VERSION);
      expect(parsed.violationsCount).toBe(1);
      expect(parsed.passesCount).toBe(28);
    });

    it("parses failed result with error message and zero counts", () => {
      const failed = {
        auditRunId: "550e8400-e29b-41d4-a716-446655440001",
        strategy: "desktop" as const,
        status: "failed" as const,
        errorMessage: "Navigation timeout after 15000ms",
        impactSummary: {
          critical: 0,
          serious: 0,
          moderate: 0,
          minor: 0,
          unknown: 0,
          total: 0,
        },
      };

      const parsed = pageAccessibilityResultSchema.parse(failed);
      expect(parsed.status).toBe("failed");
      expect(parsed.errorMessage).toBe("Navigation timeout after 15000ms");
      expect(parsed.violations).toEqual([]);
    });
  });

  describe("auditAccessibilityResponseSchema", () => {
    it("parses dual-viewport API response envelope", () => {
      const envelope = {
        auditRunId: "550e8400-e29b-41d4-a716-446655440001",
        monitoredPageId: "550e8400-e29b-41d4-a716-446655440002",
        targetUrl: "https://example.com",
        mobile: {
          auditRunId: "550e8400-e29b-41d4-a716-446655440001",
          strategy: "mobile" as const,
          status: "completed" as const,
          violationsCount: 0,
          passesCount: 35,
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
        },
        desktop: null,
      };

      const parsed = auditAccessibilityResponseSchema.parse(envelope);
      expect(parsed.provenance).toBe(ACCESSIBILITY_PROVENANCE_LABEL);
      expect(parsed.mobile?.violationsCount).toBe(0);
      expect(parsed.desktop).toBeNull();
    });
  });
});
