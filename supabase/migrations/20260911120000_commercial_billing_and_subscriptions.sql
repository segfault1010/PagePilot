-- ============================================================================
-- PagePilot — Multi-Tenant Schema Migration
-- 20260911120000_commercial_billing_and_subscriptions.sql
--
-- Milestone 7 — Task 7.1: Commercial Controls, Stripe Billing & Server-Enforced Plan Limits
--
-- 1. Creates public.subscriptions table for tenant billing state.
-- 2. Creates public.usage_records table for tenant periodic usage metrics.
-- 3. Creates public.stripe_webhook_events table for crash-safe webhook event ledger.
-- 4. Enforces strict Row-Level Security:
--    - SELECT-only for authenticated organization members on subscriptions and usage_records.
--    - Zero client write policies (NO INSERT, UPDATE, DELETE) on any billing tables.
--    - stripe_webhook_events is strictly hidden from clients.
-- 5. Implements atomic PostgreSQL functions for:
--    - create_monitored_page_atomic: race-safe page quota enforcement
--    - create_audit_run_atomic: race-safe monthly audit quota reservation & idempotent replay
--    - claim_stripe_webhook_event: crash-safe event claiming with bounded leases
--    - finalize_stripe_webhook_event: terminal status finalization
--    - apply_stripe_subscription_update_atomic: out-of-order event guard & non-destructive downgrade auto-pausing
-- ============================================================================

-- 1. Table: public.subscriptions
CREATE TABLE IF NOT EXISTS public.subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  stripe_customer_id TEXT NOT NULL,
  stripe_subscription_id TEXT,
  plan_id TEXT NOT NULL DEFAULT 'free' CHECK (plan_id IN ('free', 'pro', 'team', 'enterprise')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'trialing', 'past_due', 'canceled', 'incomplete', 'unpaid')),
  current_period_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  current_period_end TIMESTAMPTZ NOT NULL DEFAULT (NOW() + interval '30 days'),
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT false,
  grace_period_until TIMESTAMPTZ,
  stripe_event_created_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_subscriptions_org UNIQUE (organization_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_subscriptions_stripe_sub
  ON public.subscriptions(stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_subscriptions_org_status
  ON public.subscriptions(organization_id, status);

-- 2. Table: public.usage_records
CREATE TABLE IF NOT EXISTS public.usage_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  metric TEXT NOT NULL CHECK (metric IN ('audit_runs')),
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_usage_records_org_metric_period UNIQUE (organization_id, metric, period_start)
);

CREATE INDEX IF NOT EXISTS idx_usage_records_org_metric
  ON public.usage_records(organization_id, metric, period_start DESC);

-- 3. Table: public.stripe_webhook_events
CREATE TABLE IF NOT EXISTS public.stripe_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stripe_event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  event_created_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('processing', 'processed', 'failed', 'ignored')),
  payload JSONB NOT NULL,
  lease_expires_at TIMESTAMPTZ,
  retry_count INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 5,
  error_message TEXT,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stripe_webhook_events_status_lease
  ON public.stripe_webhook_events(status, lease_expires_at);

-- 4. Enable & Force Row-Level Security
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions FORCE ROW LEVEL SECURITY;

ALTER TABLE public.usage_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_records FORCE ROW LEVEL SECURITY;

ALTER TABLE public.stripe_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stripe_webhook_events FORCE ROW LEVEL SECURITY;

-- Client SELECT policies (Organization members only)
DROP POLICY IF EXISTS "org_members_select_subscriptions" ON public.subscriptions;
CREATE POLICY "org_members_select_subscriptions"
  ON public.subscriptions
  FOR SELECT
  TO authenticated
  USING (is_org_member(organization_id));

DROP POLICY IF EXISTS "org_members_select_usage_records" ON public.usage_records;
CREATE POLICY "org_members_select_usage_records"
  ON public.usage_records
  FOR SELECT
  TO authenticated
  USING (is_org_member(organization_id));

DROP POLICY IF EXISTS "no_client_select_webhook_events" ON public.stripe_webhook_events;
CREATE POLICY "no_client_select_webhook_events"
  ON public.stripe_webhook_events
  FOR SELECT
  TO authenticated
  USING (false);

-- ZERO CLIENT WRITE POLICIES (No INSERT, UPDATE, or DELETE policies are granted to authenticated/anon roles)

-- 5. Stored Procedure: create_monitored_page_atomic
CREATE OR REPLACE FUNCTION public.create_monitored_page_atomic(
  p_org_id UUID,
  p_project_id UUID,
  p_canonical_url TEXT,
  p_name TEXT,
  p_cadence TEXT,
  p_tags TEXT[],
  p_page_limit INT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_active_count INT;
  v_page RECORD;
BEGIN
  -- 1. Validate project belongs to organization
  PERFORM 1 FROM public.projects
  WHERE id = p_project_id AND organization_id = p_org_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Project not found or does not belong to specified organization'
      USING ERRCODE = 'P0002';
  END IF;

  -- 2. Lock organization row to serialize page creations
  PERFORM 1 FROM public.organizations
  WHERE id = p_org_id
  FOR UPDATE;

  -- 3. Count currently active pages
  SELECT count(*) INTO v_active_count
  FROM public.monitored_pages
  WHERE organization_id = p_org_id AND status != 'archived';

  -- 4. Check quota limit
  IF v_active_count >= p_page_limit THEN
    RAISE EXCEPTION 'PLAN_PAGE_LIMIT_EXCEEDED'
      USING ERRCODE = 'P0402';
  END IF;

  -- 5. Insert new monitored page
  INSERT INTO public.monitored_pages (
    project_id,
    organization_id,
    canonical_url,
    name,
    cadence,
    tags,
    status,
    created_at,
    updated_at
  ) VALUES (
    p_project_id,
    p_org_id,
    p_canonical_url,
    p_name,
    p_cadence,
    COALESCE(p_tags, '{}'::text[]),
    'active',
    NOW(),
    NOW()
  )
  RETURNING * INTO v_page;

  RETURN to_jsonb(v_page);
END;
$$;

-- 6. Stored Procedure: create_audit_run_atomic
CREATE OR REPLACE FUNCTION public.create_audit_run_atomic(
  p_org_id UUID,
  p_project_id UUID,
  p_page_id UUID,
  p_user_id UUID,
  p_target_url TEXT,
  p_idempotency_key TEXT,
  p_monthly_quota INT,
  p_model_version TEXT,
  p_check_version TEXT,
  p_prompt_version TEXT,
  p_scoring_version TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_existing_run RECORD;
  v_sub RECORD;
  v_period_start TIMESTAMPTZ;
  v_period_end TIMESTAMPTZ;
  v_usage_id UUID;
  v_current_usage INT;
  v_new_run RECORD;
BEGIN
  -- 1. Check idempotency key: if existing run found, return immediately without touching quota
  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_existing_run
    FROM public.audit_runs
    WHERE monitored_page_id = p_page_id AND idempotency_key = p_idempotency_key
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'run', to_jsonb(v_existing_run),
        'is_existing', true
      );
    END IF;
  END IF;

  -- 2. Lock organization to serialize run quota reservation
  PERFORM 1 FROM public.organizations
  WHERE id = p_org_id
  FOR UPDATE;

  -- 3. Lookup subscription for billing period
  SELECT * INTO v_sub
  FROM public.subscriptions
  WHERE organization_id = p_org_id;

  IF FOUND THEN
    v_period_start := v_sub.current_period_start;
    v_period_end := v_sub.current_period_end;

    -- Check past due with expired grace period
    IF v_sub.status = 'past_due' AND (v_sub.grace_period_until IS NULL OR v_sub.grace_period_until < NOW()) THEN
      RAISE EXCEPTION 'SUBSCRIPTION_PAST_DUE'
        USING ERRCODE = 'P0402';
    END IF;
  ELSE
    v_period_start := date_trunc('month', NOW());
    v_period_end := date_trunc('month', NOW()) + interval '1 month';
  END IF;

  -- 4. Upsert and lock usage record for this billing period
  INSERT INTO public.usage_records (
    organization_id,
    metric,
    period_start,
    period_end,
    quantity,
    created_at,
    updated_at
  ) VALUES (
    p_org_id,
    'audit_runs',
    v_period_start,
    v_period_end,
    0,
    NOW(),
    NOW()
  )
  ON CONFLICT (organization_id, metric, period_start)
  DO UPDATE SET updated_at = NOW()
  RETURNING id, quantity INTO v_usage_id, v_current_usage;

  SELECT quantity INTO v_current_usage
  FROM public.usage_records
  WHERE id = v_usage_id
  FOR UPDATE;

  -- 5. Quota check
  IF v_current_usage >= p_monthly_quota THEN
    RAISE EXCEPTION 'PLAN_AUDIT_QUOTA_EXCEEDED'
      USING ERRCODE = 'P0402';
  END IF;

  -- 6. Increment usage
  UPDATE public.usage_records
  SET quantity = quantity + 1, updated_at = NOW()
  WHERE id = v_usage_id;

  -- 7. Insert audit run
  INSERT INTO public.audit_runs (
    monitored_page_id,
    project_id,
    organization_id,
    invocation_type,
    status,
    target_url,
    triggered_by_user_id,
    idempotency_key,
    started_at,
    model_version,
    check_version,
    prompt_version,
    scoring_version,
    retry_count,
    max_retries,
    created_at,
    updated_at
  ) VALUES (
    p_page_id,
    p_project_id,
    p_org_id,
    'manual',
    'running',
    p_target_url,
    p_user_id,
    p_idempotency_key,
    NOW(),
    p_model_version,
    p_check_version,
    p_prompt_version,
    p_scoring_version,
    0,
    3,
    NOW(),
    NOW()
  )
  RETURNING * INTO v_new_run;

  -- 8. Update monitored page pointer
  UPDATE public.monitored_pages
  SET latest_audit_run_id = v_new_run.id, updated_at = NOW()
  WHERE id = p_page_id;

  RETURN jsonb_build_object(
    'run', to_jsonb(v_new_run),
    'is_existing', false
  );
END;
$$;

-- 7. Stored Procedure: claim_stripe_webhook_event
CREATE OR REPLACE FUNCTION public.claim_stripe_webhook_event(
  p_event_id TEXT,
  p_event_type TEXT,
  p_event_created_at TIMESTAMPTZ,
  p_payload JSONB,
  p_lease_seconds INT DEFAULT 60
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_event RECORD;
  v_lease_expires TIMESTAMPTZ;
  v_retry_count INT;
BEGIN
  -- Lock row if existing
  SELECT * INTO v_event
  FROM public.stripe_webhook_events
  WHERE stripe_event_id = p_event_id
  FOR UPDATE;

  IF NOT FOUND THEN
    -- Unseen event: claim with bounded lease
    INSERT INTO public.stripe_webhook_events (
      stripe_event_id,
      event_type,
      event_created_at,
      status,
      payload,
      lease_expires_at,
      retry_count,
      max_retries,
      created_at,
      updated_at
    ) VALUES (
      p_event_id,
      p_event_type,
      p_event_created_at,
      'processing',
      p_payload,
      NOW() + (p_lease_seconds || ' seconds')::interval,
      0,
      5,
      NOW(),
      NOW()
    )
    RETURNING lease_expires_at INTO v_lease_expires;

    RETURN jsonb_build_object(
      'action', 'process',
      'retry_count', 0,
      'lease_expires_at', v_lease_expires
    );
  END IF;

  -- Terminal event already completed
  IF v_event.status IN ('processed', 'ignored') THEN
    RETURN jsonb_build_object(
      'action', 'skip_terminal',
      'status', v_event.status
    );
  END IF;

  -- Active lease held by another worker
  IF v_event.status = 'processing' AND v_event.lease_expires_at > NOW() THEN
    RETURN jsonb_build_object(
      'action', 'in_flight',
      'lease_expires_at', v_event.lease_expires_at
    );
  END IF;

  -- Stale processing lease expired: crashed worker recovery
  IF v_event.status = 'processing' AND v_event.lease_expires_at <= NOW() THEN
    UPDATE public.stripe_webhook_events
    SET lease_expires_at = NOW() + (p_lease_seconds || ' seconds')::interval,
        retry_count = retry_count + 1,
        updated_at = NOW()
    WHERE stripe_event_id = p_event_id
    RETURNING lease_expires_at, retry_count INTO v_lease_expires, v_retry_count;

    RETURN jsonb_build_object(
      'action', 'reclaimed',
      'retry_count', v_retry_count,
      'lease_expires_at', v_lease_expires
    );
  END IF;

  -- Failed event retry
  IF v_event.status = 'failed' THEN
    IF v_event.retry_count < v_event.max_retries THEN
      UPDATE public.stripe_webhook_events
      SET status = 'processing',
          lease_expires_at = NOW() + (p_lease_seconds || ' seconds')::interval,
          retry_count = retry_count + 1,
          error_message = NULL,
          updated_at = NOW()
      WHERE stripe_event_id = p_event_id
      RETURNING lease_expires_at, retry_count INTO v_lease_expires, v_retry_count;

      RETURN jsonb_build_object(
        'action', 'retry',
        'retry_count', v_retry_count,
        'lease_expires_at', v_lease_expires
      );
    ELSE
      RETURN jsonb_build_object(
        'action', 'max_retries_exceeded',
        'retry_count', v_event.retry_count
      );
    END IF;
  END IF;

  RETURN jsonb_build_object('action', 'in_flight');
END;
$$;

-- 8. Stored Procedure: finalize_stripe_webhook_event
CREATE OR REPLACE FUNCTION public.finalize_stripe_webhook_event(
  p_event_id TEXT,
  p_status TEXT,
  p_error_message TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
BEGIN
  UPDATE public.stripe_webhook_events
  SET status = p_status,
      error_message = p_error_message,
      lease_expires_at = NULL,
      processed_at = CASE WHEN p_status IN ('processed', 'ignored') THEN NOW() ELSE processed_at END,
      updated_at = NOW()
  WHERE stripe_event_id = p_event_id;
END;
$$;

-- 9. Stored Procedure: apply_stripe_subscription_update_atomic
CREATE OR REPLACE FUNCTION public.apply_stripe_subscription_update_atomic(
  p_org_id UUID,
  p_sub_id TEXT,
  p_cust_id TEXT,
  p_plan_id TEXT,
  p_status TEXT,
  p_period_start TIMESTAMPTZ,
  p_period_end TIMESTAMPTZ,
  p_cancel_at_period_end BOOLEAN,
  p_event_created_at TIMESTAMPTZ,
  p_page_limit INT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_sub RECORD;
BEGIN
  -- Lock subscription row if exists
  SELECT * INTO v_sub
  FROM public.subscriptions
  WHERE organization_id = p_org_id
  FOR UPDATE;

  -- Monotonic timestamp guard: ignore stale/out-of-order older events
  IF FOUND AND v_sub.stripe_event_created_at IS NOT NULL AND v_sub.stripe_event_created_at > p_event_created_at THEN
    RETURN jsonb_build_object(
      'status', 'ignored',
      'reason', 'out_of_order'
    );
  END IF;

  -- Upsert subscription
  INSERT INTO public.subscriptions (
    organization_id,
    stripe_customer_id,
    stripe_subscription_id,
    plan_id,
    status,
    current_period_start,
    current_period_end,
    cancel_at_period_end,
    grace_period_until,
    stripe_event_created_at,
    created_at,
    updated_at
  ) VALUES (
    p_org_id,
    p_cust_id,
    p_sub_id,
    p_plan_id,
    p_status,
    p_period_start,
    p_period_end,
    p_cancel_at_period_end,
    CASE WHEN p_status = 'past_due' THEN NOW() + interval '7 days' ELSE NULL END,
    p_event_created_at,
    NOW(),
    NOW()
  )
  ON CONFLICT (organization_id)
  DO UPDATE SET
    stripe_customer_id = EXCLUDED.stripe_customer_id,
    stripe_subscription_id = EXCLUDED.stripe_subscription_id,
    plan_id = EXCLUDED.plan_id,
    status = EXCLUDED.status,
    current_period_start = EXCLUDED.current_period_start,
    current_period_end = EXCLUDED.current_period_end,
    cancel_at_period_end = EXCLUDED.cancel_at_period_end,
    grace_period_until = EXCLUDED.grace_period_until,
    stripe_event_created_at = EXCLUDED.stripe_event_created_at,
    updated_at = NOW();

  -- Non-destructive downgrade check: pause excess active pages
  IF p_page_limit IS NOT NULL AND p_page_limit > 0 THEN
    WITH excess_pages AS (
      SELECT id FROM public.monitored_pages
      WHERE organization_id = p_org_id AND status = 'active'
      ORDER BY updated_at ASC
      OFFSET p_page_limit
    )
    UPDATE public.monitored_pages
    SET status = 'paused', updated_at = NOW()
    WHERE id IN (SELECT id FROM excess_pages);
  END IF;

  RETURN jsonb_build_object(
    'status', 'applied',
    'plan_id', p_plan_id
  );
END;
$$;
