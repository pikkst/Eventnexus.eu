-- Disposable DB only; fixture changes always roll back.
DO $$
DECLARE
  cutoff timestamptz := '2001-01-01T00:00:00Z';
  admin_id uuid := gen_random_uuid();
  lead_a uuid := gen_random_uuid(); lead_b uuid := gen_random_uuid();
  lead_c uuid := gen_random_uuid(); lead_d uuid := gen_random_uuid();
  project_a uuid := gen_random_uuid(); project_b uuid := gen_random_uuid();
  project_c uuid := gen_random_uuid();
  quote_id uuid := gen_random_uuid();
  reply_a uuid := gen_random_uuid(); reply_b uuid := gen_random_uuid();
  message_b uuid := gen_random_uuid();
  result jsonb;
  f text := 'public.cleanup_expired_project_leads(timestamptz,integer)';
  role_name text;
  failed_constraint text;
BEGIN
  BEGIN
    -- Never operate on pre-existing expired data even in a fixture DB.
    IF EXISTS (SELECT 1 FROM public.project_leads WHERE created_at < cutoff)
    THEN RAISE EXCEPTION 'Non-fixture expired leads present'; END IF;
    INSERT INTO auth.users(id,email) VALUES (admin_id,'fixture-'||admin_id||'@example.test');
    INSERT INTO public.profiles(id,role) VALUES (admin_id,'admin');
    INSERT INTO public.project_leads(id,created_at,full_name,email,idea_description,project_type) VALUES
      (lead_a,cutoff-interval '2 days','Old quote','a@example.test','Synthetic','company_website'),
      (lead_b,cutoff-interval '1 day','Old plain','b@example.test','Synthetic','company_website'),
      (lead_c,cutoff,'At cutoff','c@example.test','Synthetic','company_website'),
      (lead_d,cutoff-interval '12 hours','Old unassigned','d@example.test','Synthetic','company_website');
    INSERT INTO public.projects(id,lead_id,status) VALUES
      (project_a,lead_a,'new'),(project_b,lead_b,'new'),(project_c,lead_c,'new');
    INSERT INTO public.project_manual_replies
      (id,project_id,lead_id,recorded_by,reported_sender,reported_recipient,received_date,subject,body)
      VALUES (reply_a,project_a,lead_a,admin_id,'a@example.test','team@example.test',current_date,'Synthetic','Fixture'),
             (reply_b,project_b,lead_b,admin_id,'b@example.test','team@example.test',current_date,'Synthetic','Fixture');
    INSERT INTO public.project_messages(id,project_id,sender_email,subject,body)
      VALUES (message_b,project_b,'team@example.test','Synthetic','Fixture');

    FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_function_privilege(role_name,f,'EXECUTE')
      THEN RAISE EXCEPTION 'Public cleanup access: %',role_name; END IF;
    END LOOP;
    IF NOT has_function_privilege('service_role',f,'EXECUTE')
      OR (SELECT prosecdef FROM pg_proc WHERE oid=f::regprocedure)
      OR has_table_privilege('service_role','eventnexus_billing_private.project_quote_drafts','DELETE')
    THEN RAISE EXCEPTION 'Cleanup ACL or history boundary mismatch'; END IF;

    SET LOCAL ROLE anon;
    BEGIN
      PERFORM public.cleanup_expired_project_leads(cutoff,1);
      RAISE EXCEPTION 'Anonymous cleanup invocation accepted';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    RESET ROLE;
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.cleanup_expired_project_leads(cutoff,1);
      RAISE EXCEPTION 'Authenticated cleanup invocation accepted';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    RESET ROLE;
    SET LOCAL ROLE service_role;
    result := public.record_project_quote_draft(project_a,lead_a,quote_id,admin_id,0,12345,'Private synthetic scope');
    IF result IS DISTINCT FROM jsonb_build_object('kind','saved','id',quote_id,'version',1)
    THEN RAISE EXCEPTION 'Fixture quote not saved'; END IF;

    -- Reproduce the original all-or-nothing deletion exactly as the old script.
    BEGIN
      DELETE FROM public.project_leads WHERE created_at < cutoff;
      RAISE EXCEPTION 'Old batch unexpectedly succeeded';
    EXCEPTION WHEN foreign_key_violation OR restrict_violation THEN
      GET STACKED DIAGNOSTICS failed_constraint = CONSTRAINT_NAME;
      IF failed_constraint IS DISTINCT FROM 'project_quote_drafts_lead_id_fkey' THEN RAISE; END IF;
    END;
    IF (SELECT count(*) FROM public.project_leads WHERE id IN (lead_a,lead_b,lead_d))<>3
    THEN RAISE EXCEPTION 'Old batch did not roll back atomically'; END IF;

    BEGIN
      PERFORM public.cleanup_expired_project_leads(NULL,1);
      RAISE EXCEPTION 'Null cutoff accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
      PERFORM public.cleanup_expired_project_leads(now()+interval '1 day',1);
      RAISE EXCEPTION 'Future cutoff accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
      PERFORM public.cleanup_expired_project_leads(cutoff,101);
      RAISE EXCEPTION 'Oversized batch accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

    result := public.cleanup_expired_project_leads(cutoff,1);
    IF result IS DISTINCT FROM jsonb_build_object('deleted',1,'remainingEligible',1,'quoteLinked',1)
    THEN RAISE EXCEPTION 'Expected partial cleanup: %',result; END IF;
    IF EXISTS (SELECT 1 FROM public.project_leads WHERE id=lead_b)
      OR (SELECT count(*) FROM public.project_leads WHERE id IN (lead_a,lead_c))<>2
      OR NOT EXISTS (SELECT 1 FROM public.projects WHERE id=project_b AND lead_id IS NULL AND status='new')
      OR NOT EXISTS (SELECT 1 FROM public.projects WHERE id=project_a AND lead_id=lead_a AND status='new')
      OR NOT EXISTS (SELECT 1 FROM public.projects WHERE id=project_c AND lead_id=lead_c)
      OR EXISTS (SELECT 1 FROM public.project_manual_replies WHERE id=reply_b)
      OR NOT EXISTS (SELECT 1 FROM public.project_manual_replies WHERE id=reply_a)
      OR NOT EXISTS (SELECT 1 FROM public.project_messages WHERE id=message_b AND project_id=project_b)
    THEN RAISE EXCEPTION 'Unintended retention or existing cascade behavior changed'; END IF;
    IF NOT EXISTS (SELECT 1 FROM eventnexus_billing_private.project_quote_drafts
      WHERE id=quote_id AND project_id=project_a AND lead_id=lead_a AND total_minor=12345
        AND version=1 AND scope='Private synthetic scope' AND recorded_by=admin_id)
    THEN RAISE EXCEPTION 'Protected quote history lost or altered'; END IF;
    result := public.record_project_quote_draft(project_a,lead_a,quote_id,admin_id,0,12345,'Private synthetic scope');
    IF result IS DISTINCT FROM jsonb_build_object('kind','saved','id',quote_id,'version',1)
    THEN RAISE EXCEPTION 'Exact quote retry no longer valid'; END IF;
    result := public.record_project_quote_draft(project_b,lead_b,gen_random_uuid(),admin_id,0,12345,'Expired');
    IF result->>'kind' IS DISTINCT FROM 'stale'
    THEN RAISE EXCEPTION 'Purged inquiry still usable'; END IF;
    result := public.record_project_quote_draft(project_c,lead_c,quote_id,admin_id,0,12345,'Private synthetic scope');
    IF result->>'kind' IS DISTINCT FROM 'conflict'
    THEN RAISE EXCEPTION 'Cross-project replay key reused'; END IF;

    result := public.cleanup_expired_project_leads(cutoff,1);
    IF result IS DISTINCT FROM jsonb_build_object('deleted',1,'remainingEligible',0,'quoteLinked',1)
      OR EXISTS(SELECT 1 FROM public.project_leads WHERE id=lead_d)
    THEN RAISE EXCEPTION 'Unassigned eligible lead was not cleaned in next batch'; END IF;
    result := public.cleanup_expired_project_leads(cutoff,1);
    IF result IS DISTINCT FROM jsonb_build_object('deleted',0,'remainingEligible',0,'quoteLinked',1)
    THEN RAISE EXCEPTION 'Repeat must continue reporting the retention exception'; END IF;
    BEGIN
      DELETE FROM public.project_leads WHERE id=lead_a;
      RAISE EXCEPTION 'Direct quote-lead protection was removed';
    EXCEPTION WHEN foreign_key_violation OR restrict_violation THEN
      GET STACKED DIAGNOSTICS failed_constraint = CONSTRAINT_NAME;
      IF failed_constraint IS DISTINCT FROM 'project_quote_drafts_lead_id_fkey' THEN RAISE; END IF;
    END;
    RESET ROLE;
    RAISE SQLSTATE 'PZ023' USING MESSAGE='Synthetic fixtures rollback';
  EXCEPTION WHEN SQLSTATE 'PZ023' THEN
    RAISE NOTICE 'PAY-001 cleanup regression, ACL, partial expiry, existing cascade, and replay checks passed';
  END;
  IF EXISTS (SELECT 1 FROM public.project_leads WHERE id IN (lead_a,lead_b,lead_c,lead_d))
    OR EXISTS (SELECT 1 FROM eventnexus_billing_private.project_quote_drafts WHERE id=quote_id)
  THEN RAISE EXCEPTION 'Cleanup fixture escaped rollback'; END IF;
END $$;
