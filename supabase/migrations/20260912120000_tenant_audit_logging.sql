-- ============================================================================
-- PagePilot — Milestone 7 Task 7.2: Tenant Audit Logging & Security Operations
-- Migration: 20260912120000_tenant_audit_logging.sql
-- ============================================================================

-- ============================================================================
-- 1. TENANT AUDIT LOGS (IMMUTABLE APPEND-ONLY EVENT LEDGER)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.tenant_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_role TEXT CHECK (actor_role IS NULL OR actor_role IN ('owner', 'admin', 'member', 'viewer', 'system')),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 2. TENANT AUDIT LOG OUTBOX (DURABLE RETRY LEDGER)
-- ============================================================================
-- Captures failed audit events during temporary outages/disconnects.
-- Flushed into public.tenant_audit_logs via drainOutbox() using atomic leases.
CREATE TABLE IF NOT EXISTS public.tenant_audit_log_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  payload JSONB NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  last_error TEXT,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 3. INDEXES
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_tenant_audit_logs_org_created
  ON public.tenant_audit_logs(organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tenant_audit_logs_org_action
  ON public.tenant_audit_logs(organization_id, action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tenant_audit_logs_org_entity
  ON public.tenant_audit_logs(organization_id, entity_type, entity_id);

CREATE INDEX IF NOT EXISTS idx_tenant_audit_log_outbox_pending
  ON public.tenant_audit_log_outbox(status, next_retry_at)
  WHERE status = 'pending';

-- ============================================================================
-- 4. ROW LEVEL SECURITY (RLS)
-- ============================================================================
ALTER TABLE public.tenant_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_audit_logs FORCE ROW LEVEL SECURITY;

ALTER TABLE public.tenant_audit_log_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_audit_log_outbox FORCE ROW LEVEL SECURITY;

-- SELECT: Only verified organization owner or admin may read audit logs.
-- Uses the established public.is_org_admin_or_owner security definer helper.
CREATE POLICY tenant_audit_logs_select_policy ON public.tenant_audit_logs
  FOR SELECT
  USING (public.is_org_admin_or_owner(organization_id));

-- Note: ZERO client INSERT, UPDATE, or DELETE policies exist for tenant_audit_logs.
-- Authenticated client writes are rejected with PostgreSQL 42501 permission denied.
-- All logging writes execute strictly server-side using service_role credentials.

-- Zero client policies exist for tenant_audit_log_outbox (invisible to client applications).

-- ============================================================================
-- 5. DATABASE-LEVEL IMMUTABILITY TRIGGER
-- ============================================================================
-- Blocks UPDATE and DELETE at the engine level, protecting against modifications
-- even when using the service_role key.
-- DELETE is forbidden unless explicitly running within an authorized workspace purge
-- transaction that executes: SET LOCAL pagepilot.allow_tenant_purge = 'on';
CREATE OR REPLACE FUNCTION public.enforce_tenant_audit_logs_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'tenant_audit_logs is append-only: updates are strictly forbidden'
      USING ERRCODE = '27000';
  END IF;

  IF TG_OP = 'DELETE' THEN
    -- Controlled purge check: allows cascade deletion during Task 7.3 workspace purge
    IF current_setting('pagepilot.allow_tenant_purge', true) = 'on' THEN
      RETURN OLD;
    END IF;

    RAISE EXCEPTION 'tenant_audit_logs is append-only: deletes are strictly forbidden'
      USING ERRCODE = '27000';
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_tenant_audit_logs_immutability ON public.tenant_audit_logs;
CREATE TRIGGER trg_tenant_audit_logs_immutability
  BEFORE UPDATE OR DELETE ON public.tenant_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_tenant_audit_logs_immutability();

-- ============================================================================
-- 6. ATOMIC CONCURRENCY-SAFE OUTBOX CLAIM RPC
-- ============================================================================
-- Atomically claims up to p_batch_size pending outbox events using FOR UPDATE SKIP LOCKED
-- so multiple background workers cannot process the same event concurrently.
CREATE OR REPLACE FUNCTION public.claim_audit_log_outbox_events(
  p_batch_size INT DEFAULT 10
)
RETURNS SETOF public.tenant_audit_log_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY
  WITH selected_events AS (
    SELECT id
    FROM public.tenant_audit_log_outbox
    WHERE status = 'pending'
      AND next_retry_at <= now()
    ORDER BY created_at ASC
    LIMIT p_batch_size
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.tenant_audit_log_outbox o
  SET
    status = 'processing',
    attempts = o.attempts + 1,
    updated_at = now()
  FROM selected_events s
  WHERE o.id = s.id
  RETURNING o.*;
END;
$$;

-- Helper RPC to verify controlled purge transaction behavior in test environments
CREATE OR REPLACE FUNCTION public.test_purge_tenant_audit_log(p_log_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  PERFORM set_config('pagepilot.allow_tenant_purge', 'on', true);
  DELETE FROM public.tenant_audit_logs WHERE id = p_log_id;
  RETURN true;
END;
$$;

