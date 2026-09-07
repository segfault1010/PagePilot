import type {
  LabPerformanceMetrics,
  FieldPerformanceMetrics,
  PerformanceOpportunity,
  PerformanceStatus,
  PerformanceStrategy,
} from "@pagepilot/contracts";
import type { DnsResolver } from "../fetch/resolver.js";

export interface PerformanceAuditRequest {
  url: string;
  strategy: PerformanceStrategy;
  apiKey?: string;
  dnsResolver?: DnsResolver;
  timeoutMs?: number;
}

export interface PerformanceAuditResult {
  strategy: PerformanceStrategy;
  status: PerformanceStatus;
  performanceScore: number | null;
  labMetrics: LabPerformanceMetrics;
  fieldMetrics: FieldPerformanceMetrics | null;
  opportunities: PerformanceOpportunity[];
  rawLighthouseVersion?: string;
  errorMessage?: string;
}

export interface DualPerformanceAuditResult {
  mobile: PerformanceAuditResult;
  desktop: PerformanceAuditResult;
  durationMs: number;
}

export interface PerformanceAuditProvider {
  audit(request: PerformanceAuditRequest): Promise<PerformanceAuditResult>;
  auditBoth(
    url: string,
    options?: Omit<PerformanceAuditRequest, "url" | "strategy">
  ): Promise<DualPerformanceAuditResult>;
}
