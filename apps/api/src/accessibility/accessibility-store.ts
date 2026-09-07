import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ACCESSIBILITY_PROVENANCE_LABEL,
  ACCESSIBILITY_SCHEMA_VERSION,
  type AccessibilityStrategy,
  type PageAccessibilityResult,
} from "@pagepilot/contracts";
import type { WorkflowAccessibilityStore } from "@pagepilot/workflows";
import {
  createPrivilegedSupabaseClient,
  createServerSupabaseClient,
  getServerAuthConfig,
} from "../auth/supabase-server.js";

function mapEvaluationRow(evalRow: any, evidenceRows: any[] = []): PageAccessibilityResult {
  return {
    id: evalRow.id,
    organizationId: evalRow.organization_id,
    projectId: evalRow.project_id,
    monitoredPageId: evalRow.monitored_page_id,
    auditRunId: evalRow.audit_run_id,
    auditReportId: evalRow.audit_report_id ?? null,
    strategy: evalRow.strategy,
    status: evalRow.status,
    violationsCount: evalRow.violations_count ?? 0,
    passesCount: evalRow.passes_count ?? 0,
    incompleteCount: evalRow.incomplete_count ?? 0,
    impactSummary: evalRow.impact_summary ?? {
      critical: 0,
      serious: 0,
      moderate: 0,
      minor: 0,
      unknown: 0,
      total: 0,
    },
    violations: evidenceRows.map((e) => ({
      id: e.id,
      ruleId: e.rule_id,
      impact: e.impact,
      description: e.description,
      help: e.help,
      helpUrl: e.help_url,
      nodesCount: e.nodes_count ?? 1,
      nodes: e.nodes ?? [],
      tags: e.tags ?? [],
    })),
    provenance: evalRow.provenance ?? ACCESSIBILITY_PROVENANCE_LABEL,
    provider: evalRow.provider ?? "axe-core",
    schemaVersion: evalRow.schema_version ?? ACCESSIBILITY_SCHEMA_VERSION,
    errorMessage: evalRow.error_message ?? null,
    createdAt: evalRow.created_at,
    updatedAt: evalRow.updated_at,
  };
}

export interface AccessibilityStore extends WorkflowAccessibilityStore {
  getAccessibilityForRun(params: {
    organizationId: string;
    projectId: string;
    pageId: string;
    auditRunId: string;
  }): Promise<{
    mobile: PageAccessibilityResult | null;
    desktop: PageAccessibilityResult | null;
  }>;
}

export class SupabaseAccessibilityStore implements AccessibilityStore {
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
          "Failed to initialize Supabase client for accessibility store: missing environment credentials."
        );
      }
      this.client = created;
    }
  }

  async getAccessibilityResults(auditRunId: string): Promise<PageAccessibilityResult[]> {
    const { data: evals, error: evalError } = await this.client
      .from("accessibility_evaluations")
      .select("*")
      .eq("audit_run_id", auditRunId);

    if (evalError) {
      throw new Error(`Failed to fetch accessibility evaluations for run ${auditRunId}: ${evalError.message}`);
    }

    if (!evals || evals.length === 0) {
      return [];
    }

    const { data: evidence, error: evidenceError } = await this.client
      .from("accessibility_evidence")
      .select("*")
      .eq("audit_run_id", auditRunId);

    if (evidenceError) {
      throw new Error(`Failed to fetch accessibility evidence for run ${auditRunId}: ${evidenceError.message}`);
    }

    const evidenceByEvalId = new Map<string, any[]>();
    for (const ev of evidence || []) {
      const list = evidenceByEvalId.get(ev.evaluation_id) ?? [];
      list.push(ev);
      evidenceByEvalId.set(ev.evaluation_id, list);
    }

    return evals.map((ev) => mapEvaluationRow(ev, evidenceByEvalId.get(ev.id) || []));
  }

  async getAccessibilityForRun(params: {
    organizationId: string;
    projectId: string;
    pageId: string;
    auditRunId: string;
  }): Promise<{
    mobile: PageAccessibilityResult | null;
    desktop: PageAccessibilityResult | null;
  }> {
    const { data: evals, error: evalError } = await this.client
      .from("accessibility_evaluations")
      .select("*")
      .eq("organization_id", params.organizationId)
      .eq("project_id", params.projectId)
      .eq("monitored_page_id", params.pageId)
      .eq("audit_run_id", params.auditRunId);

    if (evalError) {
      throw new Error(
        `Failed to fetch accessibility evaluations for audit run ${params.auditRunId}: ${evalError.message}`
      );
    }

    if (!evals || evals.length === 0) {
      return { mobile: null, desktop: null };
    }

    const { data: evidence, error: evidenceError } = await this.client
      .from("accessibility_evidence")
      .select("*")
      .eq("organization_id", params.organizationId)
      .eq("project_id", params.projectId)
      .eq("monitored_page_id", params.pageId)
      .eq("audit_run_id", params.auditRunId);

    if (evidenceError) {
      throw new Error(
        `Failed to fetch accessibility evidence for audit run ${params.auditRunId}: ${evidenceError.message}`
      );
    }

    const evidenceByEvalId = new Map<string, any[]>();
    for (const ev of evidence || []) {
      const list = evidenceByEvalId.get(ev.evaluation_id) ?? [];
      list.push(ev);
      evidenceByEvalId.set(ev.evaluation_id, list);
    }

    const results = evals.map((ev) => mapEvaluationRow(ev, evidenceByEvalId.get(ev.id) || []));
    const mobile = results.find((r) => r.strategy === "mobile") ?? null;
    const desktop = results.find((r) => r.strategy === "desktop") ?? null;

    return { mobile, desktop };
  }

  async persistAccessibilityResult(
    result: Omit<PageAccessibilityResult, "id" | "createdAt" | "updatedAt">
  ): Promise<PageAccessibilityResult> {
    const evalRow = {
      organization_id: result.organizationId,
      project_id: result.projectId,
      monitored_page_id: result.monitoredPageId,
      audit_run_id: result.auditRunId,
      audit_report_id: result.auditReportId ?? null,
      strategy: result.strategy,
      status: result.status,
      violations_count: result.violationsCount,
      passes_count: result.passesCount,
      incomplete_count: result.incompleteCount,
      impact_summary: result.impactSummary,
      provenance: result.provenance,
      provider: result.provider,
      schema_version: result.schemaVersion,
      error_message: result.errorMessage ?? null,
      updated_at: new Date().toISOString(),
    };

    const { data: savedEval, error: evalError } = await this.client
      .from("accessibility_evaluations")
      .upsert(evalRow, {
        onConflict: "audit_run_id,strategy",
      })
      .select()
      .single();

    if (evalError) {
      throw new Error(`Failed to persist accessibility evaluation: ${evalError.message}`);
    }

    // Idempotently delete previous evidence for this run & strategy before re-inserting
    await this.client
      .from("accessibility_evidence")
      .delete()
      .eq("audit_run_id", result.auditRunId)
      .eq("strategy", result.strategy);

    let savedViolations: any[] = [];
    if (result.violations && result.violations.length > 0) {
      const evidenceRows = result.violations.map((v) => ({
        evaluation_id: savedEval.id,
        organization_id: result.organizationId,
        project_id: result.projectId,
        monitored_page_id: result.monitoredPageId,
        audit_run_id: result.auditRunId,
        strategy: result.strategy,
        rule_id: v.ruleId,
        impact: v.impact,
        description: v.description,
        help: v.help,
        help_url: v.helpUrl,
        nodes_count: v.nodesCount,
        nodes: v.nodes,
        provenance: ACCESSIBILITY_PROVENANCE_LABEL,
        schema_version: ACCESSIBILITY_SCHEMA_VERSION,
      }));

      const { data: insertedEvidence, error: evidenceError } = await this.client
        .from("accessibility_evidence")
        .insert(evidenceRows)
        .select();

      if (evidenceError) {
        throw new Error(`Failed to persist accessibility evidence: ${evidenceError.message}`);
      }
      savedViolations = insertedEvidence || [];
    }

    return mapEvaluationRow(savedEval, savedViolations);
  }

  async recordAccessibilityFailure(params: {
    auditRunId: string;
    strategy: AccessibilityStrategy;
    errorMessage: string;
    organizationId?: string;
    projectId?: string;
    monitoredPageId?: string;
  }): Promise<void> {
    const row: any = {
      audit_run_id: params.auditRunId,
      strategy: params.strategy,
      status: "failed",
      violations_count: 0,
      passes_count: 0,
      incomplete_count: 0,
      impact_summary: {
        critical: 0,
        serious: 0,
        moderate: 0,
        minor: 0,
        unknown: 0,
        total: 0,
      },
      provenance: ACCESSIBILITY_PROVENANCE_LABEL,
      provider: "axe-core",
      schema_version: ACCESSIBILITY_SCHEMA_VERSION,
      error_message: params.errorMessage,
      updated_at: new Date().toISOString(),
    };

    if (params.organizationId) row.organization_id = params.organizationId;
    if (params.projectId) row.project_id = params.projectId;
    if (params.monitoredPageId) row.monitored_page_id = params.monitoredPageId;

    const { error } = await this.client
      .from("accessibility_evaluations")
      .upsert(row, {
        onConflict: "audit_run_id,strategy",
      });

    if (error) {
      console.error(`[accessibility-store] Failed to record failure: ${error.message}`);
    }
  }
}
