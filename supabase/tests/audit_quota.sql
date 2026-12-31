-- Run in a transaction as the migration owner. The entire fixture rolls back.
BEGIN;
DO $$
DECLARE
  org uuid;
  project uuid;
  page uuid;
  run uuid;
  payment uuid;
  replay jsonb;
  target text := 'https://example.com/';
BEGIN
  INSERT INTO public.organizations(name,slug) VALUES ('Quota test','quota-'||gen_random_uuid()) RETURNING id INTO org;
  INSERT INTO public.projects(organization_id,name) VALUES (org,'Quota test') RETURNING id INTO project;
  page := (public.create_monitored_page_atomic(org,project,target,null,'weekly','{}',1)->>'id')::uuid;

  run := (public.create_audit_run_atomic(org,project,page,null,target,'first',1,'model','1','1','1')#>>'{run,id}')::uuid;
  SELECT id INTO STRICT payment FROM public.usage_records WHERE organization_id=org;
  IF (SELECT quantity FROM public.usage_records WHERE id=payment) <> 1 THEN RAISE EXCEPTION 'Missing reservation'; END IF;
  BEGIN
    PERFORM public.create_audit_run_atomic(org,project,page,null,target,'full',1,'model','1','1','1');
    RAISE EXCEPTION 'In-flight quota exceeded';
  EXCEPTION WHEN SQLSTATE 'P0402' THEN NULL;
  END;
  UPDATE public.audit_runs SET status='failed',failed_at=now() WHERE id=run;
  replay := public.create_audit_run_atomic(org,project,page,null,target,'first',1,'model','1','1','1');
  IF (replay->>'is_existing')::boolean IS NOT TRUE OR (SELECT quantity FROM public.usage_records WHERE id=payment) <> 0 THEN
    RAISE EXCEPTION 'Failure or replay miscounted';
  END IF;
  PERFORM public.create_audit_run_atomic(org,project,page,null,target,'second',1,'model','1','1','1');
  UPDATE public.audit_runs SET status='failed' WHERE id=run;
  UPDATE public.audit_runs SET status='completed' WHERE organization_id=org AND idempotency_key='second';
  DELETE FROM public.audit_runs WHERE organization_id=org AND idempotency_key='second';
  IF (SELECT quantity FROM public.usage_records WHERE id=payment) <> 1 THEN RAISE EXCEPTION 'Success lost'; END IF;

  run := (public.claim_and_create_programmatic_audit_atomic(org,project,target,'api-test','fingerprint')#>>'{run,id}')::uuid;
  IF (SELECT quantity FROM public.usage_records WHERE id=payment) <> 2 THEN RAISE EXCEPTION 'API reservation missing'; END IF;
  UPDATE public.audit_runs SET status='failed' WHERE id=run;
  UPDATE public.audit_runs SET status='failed' WHERE id=run;
  IF (SELECT quantity FROM public.usage_records WHERE id=payment) <> 1 THEN RAISE EXCEPTION 'API release miscounted'; END IF;

  INSERT INTO public.audit_runs(organization_id,project_id,monitored_page_id,target_url,invocation_type,status,model_version,check_version,prompt_version,scoring_version)
    VALUES (org,project,page,target,'scheduled','running','model','1','1','1') RETURNING id INTO run;
  UPDATE public.audit_runs SET status='failed' WHERE id=run;
  IF (SELECT quantity FROM public.usage_records WHERE id=payment) <> 1 THEN RAISE EXCEPTION 'Unmetered run received credit'; END IF;
  IF EXISTS (SELECT 1 FROM pagepilot_private.audit_reservations WHERE usage_id=payment) THEN RAISE EXCEPTION 'Unsettled reservation'; END IF;
END;
$$;
SELECT 'passed' AS audit_quota;
ROLLBACK;
