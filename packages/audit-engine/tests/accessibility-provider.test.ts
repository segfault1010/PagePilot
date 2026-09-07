import { describe, expect, it } from "vitest";
import {
  ACCESSIBILITY_PROVENANCE_LABEL,
  ACCESSIBILITY_PROVIDER_NAME,
  ACCESSIBILITY_SCHEMA_VERSION,
  pageAccessibilityResultSchema,
} from "@pagepilot/contracts";
import {
  MockAccessibilityProvider,
  PlaywrightAxeProvider,
} from "../src/accessibility/index.js";

describe("Milestone 6 — Task 6.5: Accessibility Providers", () => {
  describe("MockAccessibilityProvider", () => {
    it("returns contract-valid evaluation results for mobile and desktop", async () => {
      const provider = new MockAccessibilityProvider();
      const dualResult = await provider.evaluateBoth("https://example.com");

      expect(dualResult.mobile.strategy).toBe("mobile");
      expect(dualResult.mobile.status).toBe("completed");
      expect(dualResult.mobile.provenance).toBe(ACCESSIBILITY_PROVENANCE_LABEL);
      expect(dualResult.mobile.provider).toBe(ACCESSIBILITY_PROVIDER_NAME);
      expect(dualResult.mobile.schemaVersion).toBe(ACCESSIBILITY_SCHEMA_VERSION);
      expect(dualResult.mobile.violationsCount).toBe(2);
      expect(dualResult.mobile.passesCount).toBe(32);
      expect(dualResult.mobile.impactSummary.critical).toBe(1);
      expect(dualResult.mobile.impactSummary.serious).toBe(1);
      expect(dualResult.mobile.impactSummary.total).toBe(2);

      // Verify schema conformance
      expect(() =>
        pageAccessibilityResultSchema.parse(dualResult.mobile)
      ).not.toThrow();
      expect(() =>
        pageAccessibilityResultSchema.parse(dualResult.desktop)
      ).not.toThrow();
    });

    it("supports simulated provider failures for failure isolation testing", async () => {
      const provider = new MockAccessibilityProvider({
        simulateFailure: true,
        failureMessage: "Simulated browser crash during axe evaluation",
      });

      const result = await provider.evaluate("https://example.com", {
        strategy: "desktop",
      });

      expect(result.status).toBe("failed");
      expect(result.errorMessage).toBe(
        "Simulated browser crash during axe evaluation"
      );
      expect(result.violationsCount).toBe(0);
      expect(result.violations).toHaveLength(0);
      expect(result.impactSummary.total).toBe(0);

      // Schema still parses cleanly
      expect(() => pageAccessibilityResultSchema.parse(result)).not.toThrow();
    });

    it("allows dynamic failure simulation toggling", async () => {
      const provider = new MockAccessibilityProvider();
      let res = await provider.evaluate("https://example.com");
      expect(res.status).toBe("completed");

      provider.setSimulateFailure(true, "Dynamic failure");
      res = await provider.evaluate("https://example.com");
      expect(res.status).toBe("failed");
      expect(res.errorMessage).toBe("Dynamic failure");

      provider.setSimulateFailure(false);
      res = await provider.evaluate("https://example.com");
      expect(res.status).toBe("completed");
    });
  });

  describe("PlaywrightAxeProvider Security & Boundary Checks", () => {
    it("rejects loopback IP destination without spawning browser", async () => {
      const provider = new PlaywrightAxeProvider();
      const result = await provider.evaluate("http://127.0.0.1/test");

      expect(result.status).toBe("failed");
      expect(result.errorMessage).toMatch(/blocked by ssrf policy/i);
      expect(result.violationsCount).toBe(0);
      expect(() => pageAccessibilityResultSchema.parse(result)).not.toThrow();
    });

    it("rejects non-http protocol destinations", async () => {
      const provider = new PlaywrightAxeProvider();
      const result = await provider.evaluate("file:///etc/passwd");

      expect(result.status).toBe("failed");
      expect(result.errorMessage).toMatch(/security policy rejected url/i);
      expect(result.violationsCount).toBe(0);
    });

    it("rejects cloud metadata IP destination", async () => {
      const provider = new PlaywrightAxeProvider();
      const result = await provider.evaluate("http://169.254.169.254/latest/meta-data/");

      expect(result.status).toBe("failed");
      expect(result.errorMessage).toMatch(/blocked by ssrf policy/i);
    });
  });
});
