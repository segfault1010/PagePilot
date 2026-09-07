-- ============================================================================
-- PagePilot — Milestone 6 Task 6.5: Automated axe-core Accessibility Evaluation
-- Migration: 20260910120000_accessibility_evidence.sql
-- ============================================================================

-- ============================================================================
-- 1. ACCESSIBILITY EVALUATIONS TABLE (STRATEGY AGGREGATE)
-- ============================================================================
-- Persists automated WCAG 2.1 AA evaluations per audit run and viewport strategy.
CREATE TABLE IF NOT EXISTS public.accessibility_evaluations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  monitored_page_id UUID NOT NULL REFERENCES public.monitored_pages(id) ON DELETE CASCADE,
  audit_run_id UUID NOT NULL REFERENCES public.audit_runs(id) ON DELETE CASCADE,
  audit_report_id UUID REFERENCES public.audit_reports(id) ON DELETE SET NULL,
  strategy TEXT NOT NULL CHECK (strategy IN ('mobile', 'desktop')),
  status TEXT NOT NULL CHECK (status IN ('completed', 'failed', 'unavailable')),
  violations_count INTEGER NOT NULL DEFAULT 0,
  passes_count INTEGER NOT NULL DEFAULT 0,
  incomplete_count INTEGER NOT NULL DEFAULT 0,
  impact_summary JSONB NOT NULL DEFAULT '{"critical":0,"serious":0,"moderate":0,"minor":0,"unknown":0,"total":0}'::jsonb,
  provenance TEXT NOT NULL DEFAULT 'AUTOMATED ACCESSIBILITY EVIDENCE',
  provider TEXT NOT NULL DEFAULT 'axe-core',
  schema_version TEXT NOT NULL DEFAULT '1.0.0',
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_accessibility_evaluations_run_strategy UNIQUE (audit_run_id, strategy)
);

-- ============================================================================
-- 2. ACCESSIBILITY EVIDENCE TABLE (NORMALIZED RULE VIOLATIONS)
-- ============================================================================
-- Persists individual accessibility rule violations and bounded element evidence.
-- nodes[].target is the canonical selector evidence.
CREATE TABLE IF NOT EXISTS public.accessibility_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  evaluation_id UUID REFERENCES public.accessibility_evaluations(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  monitored_page_id UUID NOT NULL REFERENCES public.monitored_pages(id) ON DELETE CASCADE,
  audit_run_id UUID NOT NULL REFERENCES public.audit_runs(id) ON DELETE CASCADE,
  strategy TEXT NOT NULL CHECK (strategy IN ('mobile', 'desktop')),
  rule_id TEXT NOT NULL,
  impact TEXT NOT NULL CHECK (impact IN ('critical', 'serious', 'moderate', 'minor', 'unknown')),
  description TEXT NOT NULL,
  help TEXT NOT NULL,
  help_url TEXT NOT NULL,
  nodes_count INTEGER NOT NULL DEFAULT 1,
  nodes JSONB NOT NULL DEFAULT '[]'::jsonb,
  provenance TEXT NOT NULL DEFAULT 'AUTOMATED ACCESSIBILITY EVIDENCE',
  schema_version TEXT NOT NULL DEFAULT '1.0.0',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 3. INDEXES
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_accessibility_evaluations_page_strategy
  ON public.accessibility_evaluations (monitored_page_id, strategy, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_accessibility_evaluations_run
  ON public.accessibility_evaluations (audit_run_id);

CREATE INDEX IF NOT EXISTS idx_accessibility_evaluations_org
  ON public.accessibility_evaluations (organization_id);

CREATE INDEX IF NOT EXISTS idx_accessibility_evidence_run
  ON public.accessibility_evidence (audit_run_id);

CREATE INDEX IF NOT EXISTS idx_accessibility_evidence_evaluation
  ON public.accessibility_evidence (evaluation_id);

CREATE INDEX IF NOT EXISTS idx_accessibility_evidence_page_rule
  ON public.accessibility_evidence (monitored_page_id, rule_id);

CREATE INDEX IF NOT EXISTS idx_accessibility_evidence_org
  ON public.accessibility_evidence (organization_id);

-- ============================================================================
-- 4. ROW-LEVEL SECURITY (RLS) & STRICT CLIENT-WRITE LOCKDOWN
-- ============================================================================
ALTER TABLE public.accessibility_evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accessibility_evaluations FORCE ROW LEVEL SECURITY;

ALTER TABLE public.accessibility_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accessibility_evidence FORCE ROW LEVEL SECURITY;

-- SELECT: Organization members (owners, admins, members, viewers) can view evidence
CREATE POLICY "org_members_select_accessibility_evaluations"
  ON public.accessibility_evaluations FOR SELECT
  USING (public.is_org_member(organization_id));

CREATE POLICY "org_members_select_accessibility_evidence"
  ON public.accessibility_evidence FOR SELECT
  USING (public.is_org_member(organization_id));

-- NO CLIENT WRITE POLICIES:
-- Neither INSERT, UPDATE, nor DELETE policies are granted to authenticated or anon roles.
-- Evidence records are created exclusively by the trusted backend workflow service role
-- (which has rolbypassrls = true), strictly preventing client-side evidence tampering or forgery.
