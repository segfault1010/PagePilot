import type {
  AccessibilityStrategy,
  PageAccessibilityResult,
} from "@pagepilot/contracts";
import type { DnsResolver } from "../fetch/resolver.js";

export interface EvaluateAccessibilityOptions {
  strategy?: AccessibilityStrategy;
  timeoutMs?: number;
  dnsResolver?: DnsResolver;
  channel?: string;
}

export interface DualAccessibilityResult {
  mobile: PageAccessibilityResult;
  desktop: PageAccessibilityResult;
}

/**
 * Pluggable provider interface for evaluating automated accessibility.
 */
export interface AccessibilityAuditProvider {
  evaluate(
    url: string,
    options?: EvaluateAccessibilityOptions
  ): Promise<PageAccessibilityResult>;

  evaluateBoth(
    url: string,
    options?: Omit<EvaluateAccessibilityOptions, "strategy">
  ): Promise<DualAccessibilityResult>;
}
