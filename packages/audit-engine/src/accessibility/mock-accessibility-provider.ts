import {
  ACCESSIBILITY_PROVENANCE_LABEL,
  ACCESSIBILITY_PROVIDER_NAME,
  ACCESSIBILITY_SCHEMA_VERSION,
  type AccessibilityStrategy,
  type AccessibilityViolation,
  type PageAccessibilityResult,
} from "@pagepilot/contracts";
import type {
  AccessibilityAuditProvider,
  DualAccessibilityResult,
  EvaluateAccessibilityOptions,
} from "./accessibility-provider.js";

export interface MockAccessibilityProviderOptions {
  simulateFailure?: boolean;
  failureMessage?: string;
  violationsByStrategy?: Partial<
    Record<AccessibilityStrategy, AccessibilityViolation[]>
  >;
  passesCount?: number;
  incompleteCount?: number;
}

export class MockAccessibilityProvider implements AccessibilityAuditProvider {
  private simulateFailure: boolean;
  private failureMessage: string;
  private violationsByStrategy: Partial<
    Record<AccessibilityStrategy, AccessibilityViolation[]>
  >;
  private passesCount: number;
  private incompleteCount: number;

  constructor(options: MockAccessibilityProviderOptions = {}) {
    this.simulateFailure = options.simulateFailure ?? false;
    this.failureMessage =
      options.failureMessage ?? "Simulated accessibility provider evaluation failure";
    this.violationsByStrategy = options.violationsByStrategy ?? {};
    this.passesCount = options.passesCount ?? 32;
    this.incompleteCount = options.incompleteCount ?? 0;
  }

  setSimulateFailure(fail: boolean, message?: string): void {
    this.simulateFailure = fail;
    if (message) this.failureMessage = message;
  }

  async evaluate(
    _url: string,
    options: EvaluateAccessibilityOptions = {}
  ): Promise<PageAccessibilityResult> {
    const strategy = options.strategy ?? "mobile";

    if (this.simulateFailure) {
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
        errorMessage: this.failureMessage,
      };
    }

    const violations =
      this.violationsByStrategy[strategy] ?? this.getDefaultViolations(strategy);

    const impactSummary = {
      critical: 0,
      serious: 0,
      moderate: 0,
      minor: 0,
      unknown: 0,
      total: violations.length,
    };

    for (const v of violations) {
      if (v.impact in impactSummary) {
        impactSummary[v.impact]++;
      } else {
        impactSummary.unknown++;
      }
    }

    return {
      auditRunId: "00000000-0000-0000-0000-000000000000",
      strategy,
      status: "completed",
      violationsCount: violations.length,
      passesCount: this.passesCount,
      incompleteCount: this.incompleteCount,
      impactSummary,
      violations,
      provenance: ACCESSIBILITY_PROVENANCE_LABEL,
      provider: ACCESSIBILITY_PROVIDER_NAME,
      schemaVersion: ACCESSIBILITY_SCHEMA_VERSION,
    };
  }

  async evaluateBoth(
    url: string,
    options: Omit<EvaluateAccessibilityOptions, "strategy"> = {}
  ): Promise<DualAccessibilityResult> {
    const mobile = await this.evaluate(url, { ...options, strategy: "mobile" });
    const desktop = await this.evaluate(url, { ...options, strategy: "desktop" });
    return { mobile, desktop };
  }

  private getDefaultViolations(
    strategy: AccessibilityStrategy
  ): AccessibilityViolation[] {
    return [
      {
        ruleId: "color-contrast",
        impact: "serious",
        description:
          "Ensures the contrast between foreground and background colors meets WCAG 2 AA thresholds",
        help: "Elements must meet minimum color contrast ratio thresholds",
        helpUrl:
          "https://dequeuniversity.com/rules/axe/4.10/color-contrast?application=axe-core",
        nodesCount: 1,
        nodes: [
          {
            target: [strategy === "mobile" ? "button.mobile-cta" : "button.desktop-cta"],
            html: `<button class="${strategy === "mobile" ? "mobile-cta" : "desktop-cta"}">Get Started</button>`,
            failureSummary: "Element has insufficient color contrast of 2.4:1 (forecast: #666 on #fff, required 4.5:1)",
          },
        ],
        tags: ["wcag2aa", "wcag143"],
      },
      {
        ruleId: "image-alt",
        impact: "critical",
        description: "Ensures <img> elements have alternate text or a role of none or presentation",
        help: "Images must have alternate text",
        helpUrl: "https://dequeuniversity.com/rules/axe/4.10/image-alt?application=axe-core",
        nodesCount: 1,
        nodes: [
          {
            target: ["img.hero-banner"],
            html: '<img src="/banner.png" class="hero-banner">',
            failureSummary: "Fix any of the following: Element does not have an alt attribute",
          },
        ],
        tags: ["wcag2a", "wcag111"],
      },
    ];
  }
}
