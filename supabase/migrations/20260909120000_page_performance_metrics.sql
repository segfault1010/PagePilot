-- ============================================================================
-- PagePilot — Milestone 6 Task 6.4: Lighthouse / PageSpeed Insights Performance
-- Migration: 20260909120000_page_performance_metrics.sql
-- ============================================================================

-- ============================================================================
-- 1. PAGE PERFORMANCE METRICS TABLE
-- ============================================================================
-- Persists measured Core Web Vitals (LCP, CLS, INP) and diagnostic performance
-- metrics from Google PageSpeed Insights / Lighthouse evaluations.
CREATE TABLE IF NOT EXISTS public.page_performance_metrics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  monitored_page_id UUID NOT NULL REFERENCES public.monitored_pages(id) ON DELETE CASCADE,
  audit_run_id UUID NOT NULL REFERENCES public.audit_runs(id) ON DELETE CASCADE,
  audit_report_id UUID REFERENCES public.audit_reports(id) ON DELETE SET NULL,
  strategy TEXT NOT NULL CHECK (strategy IN ('mobile', 'desktop')),
  status TEXT NOT NULL CHECK (status IN ('completed', 'failed', 'unavailable')),
  performance_score INTEGER CHECK (performance_score >= 0 AND performance_score <= 100),
  lab_metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
  field_metrics JSONB,
  opportunities JSONB NOT NULL DEFAULT '[]'::jsonb,
  provenance TEXT NOT NULL DEFAULT 'MEASURED PERFORMANCE EVIDENCE',
  provider TEXT NOT NULL DEFAULT 'google_pagespeed_insights',
  schema_version TEXT NOT NULL DEFAULT '1.0.0',
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_performance_metrics_run_strategy UNIQUE (audit_run_id, strategy)
);

-- ============================================================================
-- 2. INDEXES
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_page_performance_metrics_page_strategy
  ON public.page_performance_metrics (monitored_page_id, strategy, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_page_performance_metrics_run
  ON public.page_performance_metrics (audit_run_id);

CREATE INDEX IF NOT EXISTS idx_page_performance_metrics_org
  ON public.page_performance_metrics (organization_id);

-- ============================================================================
-- 3. ROW-LEVEL SECURITY (RLS)
-- ============================================================================
ALTER TABLE public.page_performance_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.page_performance_metrics FORCE ROW LEVEL SECURITY;

-- SELECT: Organization members (owners, admins, members, viewers) can view performance metrics
CREATE POLICY "org_members_select_performance_metrics"
  ON public.page_performance_metrics FOR SELECT
  USING (public.is_org_member(organization_id));

-- INSERT: Organization admins and owners can insert performance metrics (and workflow service role)
CREATE POLICY "org_admins_insert_performance_metrics"
  ON public.page_performance_metrics FOR INSERT
  WITH CHECK (public.is_org_admin_or_owner(organization_id));

-- UPDATE: Organization admins and owners can update performance metrics
CREATE POLICY "org_admins_update_performance_metrics"
  ON public.page_performance_metrics FOR UPDATE
  USING (public.is_org_admin_or_owner(organization_id))
  WITH CHECK (public.is_org_admin_or_owner(organization_id));

-- DELETE: Organization admins and owners can delete performance metrics
CREATE POLICY "org_admins_delete_performance_metrics"
  ON public.page_performance_metrics FOR DELETE
  USING (public.is_org_admin_or_owner(organization_id));
