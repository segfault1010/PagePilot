import AxeBuilder from "@axe-core/playwright";
import type { Browser, BrowserContext } from "playwright";
import {
  ACCESSIBILITY_PROVENANCE_LABEL,
  ACCESSIBILITY_PROVIDER_NAME,
  ACCESSIBILITY_SCHEMA_VERSION,
  MAX_NODES_PER_VIOLATION,
  normalizeAxeImpact,
  sanitizeAndTruncateNodeHtml,
  truncateFailureSummary,
  type AccessibilityImpact,
  type AccessibilityNode,
  type AccessibilityStrategy,
  type AccessibilityViolation,
  type PageAccessibilityResult,
} from "@pagepilot/contracts";
import type {
  AccessibilityAuditProvider,
  DualAccessibilityResult,
  EvaluateAccessibilityOptions,
} from "./accessibility-provider.js";
import { validateTargetUrl } from "../browser/browser-security.js";
import {
  createSandboxedPage,
  launchHardenedBrowser,
} from "../browser/browser-launcher.js";

const DEFAULT_TIMEOUT_MS = 20_000;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] as const;

export class PlaywrightAxeProvider implements AccessibilityAuditProvider {
  /**
   * Evaluates accessibility for a single viewport strategy.
   */
  async evaluate(
    url: string,
    options: EvaluateAccessibilityOptions = {}
  ): Promise<PageAccessibilityResult> {
    const strategy: AccessibilityStrategy = options.strategy ?? "mobile";
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    // 1. SSRF Pre-validation
    const validation = await validateTargetUrl(url, options.dnsResolver);
    if (!validation.valid) {
      return {
        auditRunId: "00000000-0000-0000-0000-000000000000",
        strategy,
        status: "failed",
        violationsCount: 0,
        passesCount: 0,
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
        provenance: ACCESSIBILITY_PROVENANCE_LABEL,
        provider: ACCESSIBILITY_PROVIDER_NAME,
        schemaVersion: ACCESSIBILITY_SCHEMA_VERSION,
        errorMessage: `Security policy rejected URL: ${validation.error}`,
      };
    }

    const targetUrl = validation.normalizedUrl ?? url;
    let browser: Browser | null = null;
    let context: BrowserContext | null = null;

    try {
      browser = await launchHardenedBrowser({ channel: options.channel });
      context = await browser.newContext({
        ignoreHTTPSErrors: false,
        bypassCSP: false,
      });

      const page = await createSandboxedPage(context, {
        deviceType: strategy,
        dnsResolver: options.dnsResolver,
      });

      try {
        await page.goto(targetUrl, {
          waitUntil: "domcontentloaded",
          timeout: timeoutMs,
        });

        // Allow microtask / DOM layout settling
        await page.waitForTimeout(500);

        // Run axe-core with WCAG 2.1 AA tags
        const axeResults = await new AxeBuilder({ page })
          .withTags([...WCAG_TAGS])
          .analyze();

        const impactSummary = {
          critical: 0,
          serious: 0,
          moderate: 0,
          minor: 0,
          unknown: 0,
          total: 0,
        };

        const violations: AccessibilityViolation[] = [];

        for (const rawV of axeResults.violations) {
          const impact: AccessibilityImpact = normalizeAxeImpact(rawV.impact);
          impactSummary[impact]++;
          impactSummary.total++;

          // Bounded nodes collection (top MAX_NODES_PER_VIOLATION snippets)
          const nodes: AccessibilityNode[] = [];
          const rawNodes = Array.isArray(rawV.nodes) ? rawV.nodes : [];

          for (const rawNode of rawNodes.slice(0, MAX_NODES_PER_VIOLATION)) {
            const targetSelectors: string[] = [];
            if (Array.isArray(rawNode.target)) {
              for (const item of rawNode.target) {
                if (typeof item === "string") {
                  targetSelectors.push(item);
                } else if (Array.isArray(item)) {
                  targetSelectors.push(item.join(" >> "));
                }
              }
            }

            nodes.push({
              target: targetSelectors,
              html: sanitizeAndTruncateNodeHtml(rawNode.html),
              failureSummary: truncateFailureSummary(rawNode.failureSummary),
            });
          }

          violations.push({
            ruleId: rawV.id,
            impact,
            description: rawV.description || "",
            help: rawV.help || "",
            helpUrl: rawV.helpUrl || "",
            nodesCount: rawNodes.length,
            nodes,
            tags: Array.isArray(rawV.tags) ? rawV.tags : [],
          });
        }

        return {
          auditRunId: "00000000-0000-0000-0000-000000000000",
          strategy,
          status: "completed",
          violationsCount: violations.length,
          passesCount: Array.isArray(axeResults.passes)
            ? axeResults.passes.length
            : 0,
          incompleteCount: Array.isArray(axeResults.incomplete)
            ? axeResults.incomplete.length
            : 0,
          impactSummary,
          violations,
          provenance: ACCESSIBILITY_PROVENANCE_LABEL,
          provider: ACCESSIBILITY_PROVIDER_NAME,
          schemaVersion: ACCESSIBILITY_SCHEMA_VERSION,
        };
      } finally {
        await page.close().catch(() => {});
      }
    } catch (err: any) {
      const message = err?.message || String(err);
      return {
        auditRunId: "00000000-0000-0000-0000-000000000000",
        strategy,
        status: "failed",
        violationsCount: 0,
        passesCount: 0,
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
        provenance: ACCESSIBILITY_PROVENANCE_LABEL,
        provider: ACCESSIBILITY_PROVIDER_NAME,
        schemaVersion: ACCESSIBILITY_SCHEMA_VERSION,
        errorMessage: message,
      };
    } finally {
      if (context) {
        await context.close().catch(() => {});
      }
      if (browser) {
        await browser.close().catch(() => {});
      }
    }
  }

  /**
   * Evaluates both mobile and desktop strategies safely.
   */
  async evaluateBoth(
    url: string,
    options: Omit<EvaluateAccessibilityOptions, "strategy"> = {}
  ): Promise<DualAccessibilityResult> {
    const mobile = await this.evaluate(url, { ...options, strategy: "mobile" });
    const desktop = await this.evaluate(url, { ...options, strategy: "desktop" });
    return { mobile, desktop };
  }
}
