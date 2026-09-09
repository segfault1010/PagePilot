-- ============================================================================
-- PagePilot — Milestone 7 Task 7.3: Workspace Data Export & GDPR Deletion
-- Migration: 20260913120000_workspace_lifecycle_and_purge.sql
-- ============================================================================

-- ============================================================================
-- 1. WORKSPACE DELETION JOBS (DURABLE LEASE-FENCED STATE MACHINE LEDGER)
-- ============================================================================
-- Tracks asynchronous, crash-safe workspace deletion lifecycle.
-- Does NOT have foreign key cascade on organization_id so that the job history
-- and status survive organization purge for post-database storage cleanup.
CREATE TABLE IF NOT EXISTS public.workspace_deletion_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  organization_slug TEXT NOT NULL,
  actor_user_id UUID NOT NULL,
  stripe_subscription_id TEXT,
  stripe_customer_id TEXT,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'canceling_billing', 'purging_database', 'cleaning_storage', 'completed', 'failed')),
  lease_token UUID NOT NULL DEFAULT gen_random_uuid(),
  lease_expires_at TIMESTAMPTZ,
  attempts INT NOT NULL DEFAULT 0,
  last_error TEXT,
  storage_objects_deleted INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_workspace_deletion_jobs_org
  ON public.workspace_deletion_jobs(organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_workspace_deletion_jobs_pending
  ON public.workspace_deletion_jobs(state, lease_expires_at)
  WHERE state NOT IN ('completed', 'failed');

-- ============================================================================
-- 2. ROW LEVEL SECURITY (RLS) FOR WORKSPACE DELETION JOBS
-- ============================================================================
ALTER TABLE public.workspace_deletion_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_deletion_jobs FORCE ROW LEVEL SECURITY;

-- SELECT policy: Only organization owners can query deletion jobs for their organization
CREATE POLICY workspace_deletion_jobs_select_policy ON public.workspace_deletion_jobs
  FOR SELECT
  USING (public.is_org_owner(organization_id));

-- Zero client write policies (all mutations execute server-side via service_role or RPCs)

-- ============================================================================
-- 3. ATOMIC STORED PROCEDURE: CLAIM WORKSPACE DELETION JOB WITH LEASE FENCING
-- ============================================================================
CREATE OR REPLACE FUNCTION public.claim_workspace_deletion_job(
  p_batch_size INT DEFAULT 1
)
RETURNS TABLE (
  job_id UUID,
  organization_id UUID,
  organization_slug TEXT,
  actor_user_id UUID,
  stripe_subscription_id TEXT,
  stripe_customer_id TEXT,
  state TEXT,
  lease_token UUID,
  attempts INT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_new_token UUID := gen_random_uuid();
BEGIN
  RETURN QUERY
  WITH selected AS (
    SELECT id
    FROM public.workspace_deletion_jobs
    WHERE workspace_deletion_jobs.state NOT IN ('completed', 'failed')
      AND (workspace_deletion_jobs.lease_expires_at IS NULL OR workspace_deletion_jobs.lease_expires_at <= now())
    ORDER BY workspace_deletion_jobs.created_at ASC
    LIMIT p_batch_size
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.workspace_deletion_jobs j
  SET
    lease_token = v_new_token,
    lease_expires_at = now() + interval '60 seconds',
    attempts = j.attempts + 1,
    updated_at = now()
  FROM selected s
  WHERE j.id = s.id
  RETURNING j.id, j.organization_id, j.organization_slug, j.actor_user_id,
            j.stripe_subscription_id, j.stripe_customer_id, j.state,
            j.lease_token, j.attempts;
END;
$$;

-- ============================================================================
-- 4. ATOMIC STORED PROCEDURE: ADVANCE WORKSPACE DELETION JOB WITH LEASE FENCING
-- ============================================================================
CREATE OR REPLACE FUNCTION public.advance_workspace_deletion_job(
  p_job_id UUID,
  p_lease_token UUID,
  p_new_state TEXT,
  p_error TEXT DEFAULT NULL,
  p_storage_deleted INT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rows_affected INT;
BEGIN
  UPDATE public.workspace_deletion_jobs
  SET
    state = p_new_state,
    last_error = p_error,
    storage_objects_deleted = COALESCE(p_storage_deleted, storage_objects_deleted),
    lease_expires_at = CASE WHEN p_new_state IN ('completed', 'failed') THEN NULL ELSE now() + interval '60 seconds' END,
    updated_at = now()
  WHERE id = p_job_id
    AND lease_token = p_lease_token;

  GET DIAGNOSTICS v_rows_affected = ROW_COUNT;
  RETURN v_rows_affected > 0;
END;
$$;

-- ============================================================================
-- 5. ATOMIC STORED PROCEDURE: PURGE WORKSPACE ATOMIC
-- ============================================================================
-- Enforces owner authorization inside PostgreSQL, verifies confirmation slug,
-- verifies confirmation phrase ("DELETE WORKSPACE"), sets transaction-local
-- pagepilot.allow_tenant_purge = 'on', and executes cascade deletion of the
-- organization and all 25 tenant child tables.
DROP FUNCTION IF EXISTS public.purge_workspace_atomic(UUID, UUID, TEXT);

CREATE OR REPLACE FUNCTION public.purge_workspace_atomic(
  p_org_id UUID,
  p_actor_user_id UUID,
  p_confirm_slug TEXT,
  p_confirmation_phrase TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_org_name TEXT;
  v_org_slug TEXT;
  v_is_owner BOOLEAN;
BEGIN
  -- 1. Verify confirmation phrase inside PostgreSQL
  IF p_confirmation_phrase IS NULL OR p_confirmation_phrase <> 'DELETE WORKSPACE' THEN
    RAISE EXCEPTION 'Invalid confirmation phrase: expected "DELETE WORKSPACE", got "%"', COALESCE(p_confirmation_phrase, '')
      USING ERRCODE = '22023';
  END IF;

  -- 2. Session check: if called within authenticated session context, actor must match session
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_actor_user_id THEN
    RAISE EXCEPTION 'Actor identity mismatch: authenticated user does not match actor parameter'
      USING ERRCODE = '42501';
  END IF;

  -- 3. Lock organization row FOR UPDATE to serialize concurrent deletion requests
  SELECT name, slug INTO v_org_name, v_org_slug
  FROM public.organizations
  WHERE id = p_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'WORKSPACE_NOT_FOUND',
      'message', 'Workspace not found or already deleted.'
    );
  END IF;

  -- 4. Strict owner authorization check inside SECURITY DEFINER function
  SELECT EXISTS (
    SELECT 1 FROM public.memberships
    WHERE organization_id = p_org_id
      AND user_id = p_actor_user_id
      AND role = 'owner'
  ) INTO v_is_owner;

  IF NOT v_is_owner THEN
    RAISE EXCEPTION 'Unauthorized: actor % is not an owner of organization %', p_actor_user_id, p_org_id
      USING ERRCODE = '42501';
  END IF;

  -- 5. Verify confirmation slug
  IF v_org_slug <> p_confirm_slug THEN
    RAISE EXCEPTION 'Confirmation slug mismatch: expected %, got %', v_org_slug, p_confirm_slug
      USING ERRCODE = '22023';
  END IF;

  -- 6. Enable controlled purge for the CURRENT TRANSACTION ONLY
  PERFORM set_config('pagepilot.allow_tenant_purge', 'on', true);

  -- 7. Delete organization; cascades to all 25 child tables + outbox
  DELETE FROM public.organizations WHERE id = p_org_id;

  RETURN jsonb_build_object(
    'success', true,
    'organization_id', p_org_id,
    'organization_name', v_org_name,
    'organization_slug', v_org_slug
  );
END;
$$;

-- ============================================================================
-- 6. PERMISSIONS & ROLE LOCKDOWN
-- ============================================================================
REVOKE ALL ON FUNCTION public.purge_workspace_atomic(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.purge_workspace_atomic(UUID, UUID, TEXT, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.claim_workspace_deletion_job(INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_workspace_deletion_job(INT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.advance_workspace_deletion_job(UUID, UUID, TEXT, TEXT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.advance_workspace_deletion_job(UUID, UUID, TEXT, TEXT, INT) TO authenticated, service_role;

