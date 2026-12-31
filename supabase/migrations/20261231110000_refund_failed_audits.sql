-- Only the two existing reservation RPCs can write this ledger. A scheduled
-- run or a direct audit_runs insert never receives a quota credit.
CREATE SCHEMA IF NOT EXISTS pagepilot_private;
REVOKE ALL ON SCHEMA pagepilot_private FROM PUBLIC, anon, authenticated;

CREATE TABLE pagepilot_private.audit_reservations (
  run_id uuid PRIMARY KEY REFERENCES public.audit_runs(id) ON DELETE CASCADE,
  usage_id uuid NOT NULL REFERENCES public.usage_records(id) ON DELETE CASCADE
);
CREATE INDEX audit_reservations_usage_idx ON pagepilot_private.audit_reservations(usage_id);
ALTER TABLE pagepilot_private.audit_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE pagepilot_private.audit_reservations FROM PUBLIC, anon, authenticated;

-- Status writers have no permission to change usage directly. Consume the
-- reservation once in the same transaction as the terminal status update.
CREATE FUNCTION pagepilot_private.settle_audit_reservation()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  reserved_usage uuid;
BEGIN
  DELETE FROM pagepilot_private.audit_reservations
    WHERE run_id = OLD.id RETURNING usage_id INTO reserved_usage;

  IF reserved_usage IS NOT NULL AND NEW.status = 'failed' THEN
    UPDATE public.usage_records
       SET quantity = quantity - 1, updated_at = now()
     WHERE id = reserved_usage AND metric = 'audit_runs' AND quantity > 0;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION pagepilot_private.settle_audit_reservation() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER settle_audit_reservation
AFTER UPDATE OF status ON public.audit_runs
FOR EACH ROW WHEN (NEW.status IN ('completed', 'failed') AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION pagepilot_private.settle_audit_reservation();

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
SET search_path = ''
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

  INSERT INTO pagepilot_private.audit_reservations(run_id, usage_id)
  VALUES (v_new_run.id, v_usage_id);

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
SET search_path = ''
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
  v_usage_id UUID;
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
  -- Conditional upsert serializes even when there is no subscription row.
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
    updated_at = now()
  WHERE usage_records.quantity < v_monthly_quota
  RETURNING id INTO v_usage_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PLAN_AUDIT_QUOTA_EXCEEDED' USING ERRCODE = 'P0402';
  END IF;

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

  INSERT INTO pagepilot_private.audit_reservations(run_id, usage_id)
  VALUES (v_new_run.id, v_usage_id);


  RETURN jsonb_build_object(
    'is_existing', false,
    'should_dispatch_workflow', (COALESCE(p_execution_mode, 'async') = 'async'),
    'monitored_page_id', v_page_id,
    'run', to_jsonb(v_new_run)
  );
END;
$$;
