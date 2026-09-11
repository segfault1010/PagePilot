-- ============================================================================
-- Migration: 20260914120000_api_keys.sql
-- Description: Programmatic API Keys, Usage Governance, and Atomic Idempotency
-- Milestone: 7, Task 7.4
-- ============================================================================

-- 1. Create api_keys table (26th tenant-owned table, 30th table in database)
CREATE TABLE IF NOT EXISTS public.api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) >= 1 AND char_length(name) <= 64),
  key_prefix TEXT NOT NULL CHECK (char_length(key_prefix) >= 8 AND char_length(key_prefix) <= 24),
  key_hash TEXT NOT NULL UNIQUE,
  scopes TEXT[] NOT NULL DEFAULT '{}',
  created_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  revoked_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Add request_fingerprint and execution_mode columns to audit_runs
ALTER TABLE public.audit_runs
  ADD COLUMN IF NOT EXISTS request_fingerprint TEXT,
  ADD COLUMN IF NOT EXISTS execution_mode TEXT NOT NULL DEFAULT 'async' CHECK (execution_mode IN ('async', 'sync'));

-- 3. Unique index for organization-scoped idempotency across audit_runs
CREATE UNIQUE INDEX IF NOT EXISTS uq_audit_runs_org_idempotency
  ON public.audit_runs(organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 4. Index for efficient server-side recovery of stale queued async runs
CREATE INDEX IF NOT EXISTS idx_audit_runs_queued_recovery
  ON public.audit_runs(status, execution_mode, created_at)
  WHERE status = 'queued' AND execution_mode = 'async';

-- 5. Indexes on api_keys
CREATE UNIQUE INDEX IF NOT EXISTS uq_api_keys_key_hash ON public.api_keys(key_hash);
CREATE INDEX IF NOT EXISTS idx_api_keys_org_active ON public.api_keys(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_api_keys_prefix ON public.api_keys(key_prefix);

-- 6. Row-Level Security on api_keys
ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.api_keys FORCE ROW LEVEL SECURITY;

-- SELECT policy: Owner and Admin only
CREATE POLICY api_keys_select_policy ON public.api_keys
  FOR SELECT
  USING (public.is_org_admin_or_owner(organization_id));

-- Direct client mutations withheld: all INSERT/UPDATE/DELETE handled via service role

-- 7. Atomic Stored Procedure: Composing create_monitored_page_atomic, Idempotency & Execution Mode
CREATE OR REPLACE FUNCTION public.claim_and_create_programmatic_audit_atomic(
  p_org_id UUID,
  p_project_id UUID,
  p_canonical_url TEXT,
  p_idempotency_key TEXT,
  p_request_fingerprint TEXT,
  p_execution_mode TEXT DEFAULT 'async',
  p_model_version TEXT DEFAULT 'gemini-2.5-flash',
  p_check_version TEXT DEFAULT '2026-08-27',
  p_prompt_version TEXT DEFAULT '2026-08-27',
  p_scoring_version TEXT DEFAULT '2026-08-27'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_sub RECORD;
  v_existing RECORD;
  v_page_id UUID;
  v_page_quota INT;
  v_monthly_quota INT;
  v_now TIMESTAMPTZ := now();
  v_month_start TIMESTAMPTZ := date_trunc('month', v_now);
  v_month_end TIMESTAMPTZ := date_trunc('month', v_now) + interval '1 month';
  v_usage_count INT := 0;
  v_new_run RECORD;
  v_page_json JSONB;
BEGIN
  -- 1. Lock subscription row to serialize concurrent programmatic requests for this organization
  SELECT plan_id, status INTO v_sub
  FROM public.subscriptions
  WHERE organization_id = p_org_id
  FOR UPDATE;

  -- Fallback to free tier defaults if subscription row is uninitialized
  IF NOT FOUND THEN
    v_page_quota := 1;
    v_monthly_quota := 10;
  ELSE
    -- Check subscription grace period
    IF v_sub.status = 'past_due' THEN
      RAISE EXCEPTION 'SUBSCRIPTION_PAST_DUE' USING ERRCODE = 'P0402';
    END IF;

    -- Authoritatively derive plan limits from subscription plan_id
    CASE v_sub.plan_id
      WHEN 'pro' THEN
        v_page_quota := 5;
        v_monthly_quota := 100;
      WHEN 'team' THEN
        v_page_quota := 25;
        v_monthly_quota := 500;
      WHEN 'enterprise' THEN
        v_page_quota := 999999;
        v_monthly_quota := 999999;
      ELSE
        v_page_quota := 1;
        v_monthly_quota := 10;
    END CASE;
  END IF;

  -- 2. Check for existing audit run under (organization_id, idempotency_key)
  SELECT id, status, request_fingerprint, execution_mode, monitored_page_id, project_id, target_url, created_at, completed_at
  INTO v_existing
  FROM public.audit_runs
  WHERE organization_id = p_org_id
    AND idempotency_key = p_idempotency_key;

  IF FOUND THEN
    -- Parameter mismatch check: parameter tampering detection
    IF v_existing.request_fingerprint IS NOT NULL AND v_existing.request_fingerprint <> p_request_fingerprint THEN
      RAISE EXCEPTION 'IDEMPOTENCY_KEY_REUSE_WITH_DIFFERENT_PARAMS' USING ERRCODE = 'P0409';
    END IF;

    -- Return existing run with 0 additional resource or quota consumption
    RETURN jsonb_build_object(
      'is_existing', true,
      'should_dispatch_workflow', false,
      'monitored_page_id', v_existing.monitored_page_id,
      'run', to_jsonb(v_existing)
    );
  END IF;

  -- 3. Enforce project tenant ownership inside RPC
  IF NOT EXISTS (
    SELECT 1 FROM public.projects
    WHERE id = p_project_id AND organization_id = p_org_id
  ) THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND' USING ERRCODE = 'P0404';
  END IF;

  -- 4. Genuinely new request: resolve or create monitored page reusing create_monitored_page_atomic
  SELECT id INTO v_page_id
  FROM public.monitored_pages
  WHERE project_id = p_project_id
    AND canonical_url = p_canonical_url;

  IF NOT FOUND THEN
    -- Compose existing Task 7.1 primitive: enforces authoritative active page quota and concurrency locks
    v_page_json := public.create_monitored_page_atomic(
      p_org_id,
      p_project_id,
      p_canonical_url,
      NULL,
      'weekly',
      '{}'::text[],
      v_page_quota
    );
    v_page_id := (v_page_json->>'id')::UUID;
  END IF;

  -- 5. Reserve monthly audit quota in usage_records
  SELECT COALESCE(quantity, 0) INTO v_usage_count
  FROM public.usage_records
  WHERE organization_id = p_org_id
    AND period_start = v_month_start;

  IF v_usage_count >= v_monthly_quota THEN
    RAISE EXCEPTION 'PLAN_AUDIT_QUOTA_EXCEEDED' USING ERRCODE = 'P0402';
  END IF;

  -- Increment usage record
  INSERT INTO public.usage_records (
    organization_id,
    metric,
    period_start,
    period_end,
    quantity
  ) VALUES (
    p_org_id,
    'audit_runs',
    v_month_start,
    v_month_end,
    1
  ) ON CONFLICT (organization_id, metric, period_start)
  DO UPDATE SET
    quantity = usage_records.quantity + 1,
    updated_at = now();

  -- 6. Insert new audit run with request_fingerprint and execution_mode
  INSERT INTO public.audit_runs (
    organization_id,
    project_id,
    monitored_page_id,
    target_url,
    invocation_type,
    execution_mode,
    status,
    idempotency_key,
    request_fingerprint,
    model_version,
    check_version,
    prompt_version,
    scoring_version,
    created_at,
    updated_at
  ) VALUES (
    p_org_id,
    p_project_id,
    v_page_id,
    p_canonical_url,
    'manual',
    COALESCE(p_execution_mode, 'async'),
    'queued',
    p_idempotency_key,
    p_request_fingerprint,
    p_model_version,
    p_check_version,
    p_prompt_version,
    p_scoring_version,
    v_now,
    v_now
  ) RETURNING * INTO v_new_run;

  RETURN jsonb_build_object(
    'is_existing', false,
    'should_dispatch_workflow', (COALESCE(p_execution_mode, 'async') = 'async'),
    'monitored_page_id', v_page_id,
    'run', to_jsonb(v_new_run)
  );
END;
$$;
