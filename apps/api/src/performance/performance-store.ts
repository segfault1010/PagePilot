import type { SupabaseClient } from "@supabase/supabase-js";
import {
  PERFORMANCE_PROVENANCE_LABEL,
  PERFORMANCE_SCHEMA_VERSION,
  type PagePerformanceResult,
  type PerformanceStrategy,
} from "@pagepilot/contracts";
import type { WorkflowPerformanceStore } from "@pagepilot/workflows";
import {
  createPrivilegedSupabaseClient,
  createServerSupabaseClient,
  getServerAuthConfig,
} from "../auth/supabase-server.js";

function mapPerformanceRow(row: any): PagePerformanceResult {
  return {
    id: row.id,
    organizationId: row.organization_id,
    projectId: row.project_id,
    monitoredPageId: row.monitored_page_id,
    auditRunId: row.audit_run_id,
    auditReportId: row.audit_report_id ?? null,
    strategy: row.strategy,
    status: row.status,
    performanceScore: row.performance_score ?? null,
    labMetrics: row.lab_metrics ?? {},
    fieldMetrics: row.field_metrics ?? null,
    opportunities: row.opportunities ?? [],
    provenance: row.provenance ?? PERFORMANCE_PROVENANCE_LABEL,
    provider: row.provider ?? "google_pagespeed_insights",
    schemaVersion: row.schema_version ?? PERFORMANCE_SCHEMA_VERSION,
    errorMessage: row.error_message ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface PerformanceStore extends WorkflowPerformanceStore {
  getPerformanceForRun(params: {
    organizationId: string;
    projectId: string;
    pageId: string;
    auditRunId: string;
  }): Promise<{
    mobile: PagePerformanceResult | null;
    desktop: PagePerformanceResult | null;
  }>;
}

export class SupabasePerformanceStore implements PerformanceStore {
  private client: SupabaseClient;

  constructor(client?: SupabaseClient, authToken?: string) {
    if (client) {
      this.client = client;
    } else {
      const created = authToken
        ? createServerSupabaseClient(getServerAuthConfig(), authToken)
        : createPrivilegedSupabaseClient(getServerAuthConfig());

      if (!created) {
        throw new Error(
          "Failed to initialize Supabase client for performance store: missing environment credentials."
        );
      }
      this.client = created;
    }
  }

  async getPerformanceMetrics(auditRunId: string): Promise<PagePerformanceResult[]> {
    const { data, error } = await this.client
      .from("page_performance_metrics")
      .select("*")
      .eq("audit_run_id", auditRunId);

    if (error) {
      throw new Error(`Failed to fetch performance metrics for run ${auditRunId}: ${error.message}`);
    }

    return (data || []).map(mapPerformanceRow);
  }

  async getPerformanceForRun(params: {
    organizationId: string;
    projectId: string;
    pageId: string;
    auditRunId: string;
  }): Promise<{
    mobile: PagePerformanceResult | null;
    desktop: PagePerformanceResult | null;
  }> {
    const { data, error } = await this.client
      .from("page_performance_metrics")
      .select("*")
      .eq("organization_id", params.organizationId)
      .eq("project_id", params.projectId)
      .eq("monitored_page_id", params.pageId)
      .eq("audit_run_id", params.auditRunId);

    if (error) {
      throw new Error(
        `Failed to fetch performance metrics for audit run ${params.auditRunId}: ${error.message}`
      );
    }

    const rows = (data || []).map(mapPerformanceRow);
    const mobile = rows.find((r) => r.strategy === "mobile") ?? null;
    const desktop = rows.find((r) => r.strategy === "desktop") ?? null;

    return { mobile, desktop };
  }

  async persistPerformanceMetrics(
    result: Omit<PagePerformanceResult, "id" | "createdAt" | "updatedAt">
  ): Promise<PagePerformanceResult> {
    const row = {
      organization_id: result.organizationId,
      project_id: result.projectId,
      monitored_page_id: result.monitoredPageId,
      audit_run_id: result.auditRunId,
      audit_report_id: result.auditReportId ?? null,
      strategy: result.strategy,
      status: result.status,
      performance_score: result.performanceScore,
      lab_metrics: result.labMetrics,
      field_metrics: result.fieldMetrics,
      opportunities: result.opportunities,
      provenance: result.provenance,
      provider: result.provider,
      schema_version: result.schemaVersion,
      error_message: result.errorMessage ?? null,
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await this.client
      .from("page_performance_metrics")
      .upsert(row, {
        onConflict: "audit_run_id,strategy",
      })
      .select()
      .single();

    if (error) {
      throw new Error(`Failed to persist performance metrics: ${error.message}`);
    }

    return mapPerformanceRow(data);
  }

  async recordPerformanceFailure(params: {
    auditRunId: string;
    strategy: PerformanceStrategy;
    errorMessage: string;
    organizationId?: string;
    projectId?: string;
    monitoredPageId?: string;
  }): Promise<void> {
    const row: any = {
      audit_run_id: params.auditRunId,
      strategy: params.strategy,
      status: "failed",
      performance_score: null,
      lab_metrics: {},
      field_metrics: null,
      opportunities: [],
      provenance: PERFORMANCE_PROVENANCE_LABEL,
      provider: "google_pagespeed_insights",
      schema_version: PERFORMANCE_SCHEMA_VERSION,
      error_message: params.errorMessage,
      updated_at: new Date().toISOString(),
    };

    if (params.organizationId) row.organization_id = params.organizationId;
    if (params.projectId) row.project_id = params.projectId;
    if (params.monitoredPageId) row.monitored_page_id = params.monitoredPageId;

    await this.client
      .from("page_performance_metrics")
      .upsert(row, {
        onConflict: "audit_run_id,strategy",
      });
  }
}
