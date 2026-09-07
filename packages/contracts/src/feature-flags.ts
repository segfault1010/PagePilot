/**
 * Centralized feature flags and configuration resolution for PagePilot.
 * Follows AGENTS.md Section 19:
 * - Feature flags should support safe rollout.
 * - Centralized feature-flag evaluation; disabled features fail closed.
 */

export const FEATURE_FLAGS = {
  BILLING: "billing",
} as const;

export type FeatureFlag = (typeof FEATURE_FLAGS)[keyof typeof FEATURE_FLAGS];

export type BillingMode = "enforced" | "bypass";

export class ConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigurationError";
  }
}

/**
 * Authoritatively resolves the active billing mode.
 * Mandatory rules:
 * 1. In production (NODE_ENV === 'production'), BILLING_MODE MUST be 'enforced'.
 *    Any attempt to set bypass mode in production throws a fatal ConfigurationError (fail closed).
 * 2. In non-production environments (test, development, CI), BILLING_MODE can be set to 'bypass'
 *    for offline testing without live Stripe credentials or quota checks.
 * 3. Default is 'enforced' across all environments to ensure tests run against full quota logic.
 */
declare const process: any;

export function resolveBillingMode(
  env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {},
): BillingMode {
  const nodeEnv = env.NODE_ENV;
  const configuredMode = (
    env.BILLING_MODE ||
    env.PAGEPILOT_BILLING_MODE ||
    ""
  ).toLowerCase().trim();

  const isBypassRequested = configuredMode === "bypass";

  if (nodeEnv === "production") {
    if (isBypassRequested) {
      throw new ConfigurationError(
        'BILLING_MODE="bypass" is strictly prohibited in production environments.',
      );
    }
    return "enforced";
  }

  if (isBypassRequested) {
    return "bypass";
  }

  return "enforced";
}
