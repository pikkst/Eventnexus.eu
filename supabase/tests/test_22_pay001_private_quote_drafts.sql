-- Synthetic local/CI fixture. All changes roll back.
DO $$
DECLARE
  admin_id uuid:=gen_random_uuid(); member_id uuid:=gen_random_uuid();
  lead_a uuid:=gen_random_uuid(); lead_b uuid:=gen_random_uuid();
  project_a uuid:=gen_random_uuid(); project_b uuid:=gen_random_uuid();
  first_id uuid:=gen_random_uuid(); second_id uuid:=gen_random_uuid();
  result jsonb; role_name text; privilege_name text;
  tbl text:='eventnexus_billing_private.project_quote_drafts';
  f text:='public.record_project_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)';
  internal_f text:='eventnexus_billing_private.record_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)';
BEGIN
  BEGIN
    INSERT INTO auth.users(id,email) VALUES
      (admin_id,'admin-'||admin_id||'@example.test'),(member_id,'member-'||member_id||'@example.test');
    INSERT INTO public.profiles(id,role) VALUES(admin_id,'admin'),(member_id,'user');
    INSERT INTO public.project_leads(id,full_name,email,idea_description,project_type) VALUES
      (lead_a,'Synthetic A','a@example.test','Test only','company_website'),
      (lead_b,'Synthetic B','b@example.test','Test only','company_website');
    INSERT INTO public.projects(id,lead_id,status,project_value_estimate)
      VALUES(project_a,lead_a,'new',999.99),(project_b,lead_b,'new',10);

    FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_schema_privilege(role_name,'eventnexus_billing_private','USAGE')
        OR has_function_privilege(role_name,f,'EXECUTE')
        OR has_function_privilege(role_name,internal_f,'EXECUTE')
      THEN RAISE EXCEPTION 'Unexpected quote access for %',role_name; END IF;
      FOREACH privilege_name IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE'] LOOP
        IF has_table_privilege(role_name,tbl,privilege_name) THEN RAISE EXCEPTION 'Unexpected table grant'; END IF;
      END LOOP;
    END LOOP;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=tbl::regclass)
      OR NOT has_table_privilege('service_role',tbl,'SELECT')
      OR NOT has_function_privilege('service_role',f,'EXECUTE')
    THEN RAISE EXCEPTION 'Private boundary mismatch'; END IF;
    FOREACH privilege_name IN ARRAY ARRAY['INSERT','UPDATE','DELETE','TRUNCATE'] LOOP
      IF has_table_privilege('service_role',tbl,privilege_name) THEN RAISE EXCEPTION 'Direct service write'; END IF;
    END LOOP;

    SET LOCAL ROLE service_role;
    result:=public.record_project_quote_draft(project_a,lead_a,first_id,member_id,0,12345,'Scope v1');
    IF result->>'kind' IS DISTINCT FROM 'forbidden' THEN RAISE EXCEPTION 'Member accepted'; END IF;
    result:=public.record_project_quote_draft(project_a,lead_b,first_id,admin_id,0,12345,'Scope v1');
    IF result->>'kind' IS DISTINCT FROM 'stale' THEN RAISE EXCEPTION 'Wrong lead accepted'; END IF;
    result:=public.record_project_quote_draft(gen_random_uuid(),lead_a,first_id,admin_id,0,12345,'Scope v1');
    IF result->>'kind' IS DISTINCT FROM 'not_found' THEN RAISE EXCEPTION 'Unknown project accepted'; END IF;
    result:=public.record_project_quote_draft(project_a,lead_a,first_id,admin_id,0,0,'Scope v1');
    IF result->>'kind' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'Zero accepted'; END IF;
    result:=public.record_project_quote_draft(project_a,lead_a,first_id,admin_id,0,1000000000000,'Scope v1');
    IF result->>'kind' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'Oversized amount accepted'; END IF;
    result:=public.record_project_quote_draft(project_a,lead_a,first_id,admin_id,0,12345,' ');
    IF result->>'kind' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'Blank scope accepted'; END IF;
    result:=public.record_project_quote_draft(project_a,lead_a,first_id,admin_id,0,12345,repeat('a',4001));
    IF result->>'kind' IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'Oversized scope accepted'; END IF;
    result:=public.record_project_quote_draft(project_a,lead_a,first_id,admin_id,1,12345,'Scope v1');
    IF result->>'kind' IS DISTINCT FROM 'stale' THEN RAISE EXCEPTION 'Skipped version accepted'; END IF;
    IF EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts WHERE project_id IN (project_a,project_b))
    THEN RAISE EXCEPTION 'Rejected requests wrote drafts'; END IF;
    FOR i IN 1..2 LOOP
      result:=public.record_project_quote_draft(project_a,lead_a,first_id,admin_id,0,12345,'Scope v1');
      IF result IS DISTINCT FROM jsonb_build_object('kind','saved','id',first_id,'version',1)
        THEN RAISE EXCEPTION 'Save/replay failed: %', result; END IF;
    END LOOP;
    result:=public.record_project_quote_draft(project_a,lead_a,first_id,admin_id,0,12346,'Scope v1');
    IF result->>'kind' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'Changed amount reused intent'; END IF;
    result:=public.record_project_quote_draft(project_b,lead_b,first_id,admin_id,0,12345,'Scope v1');
    IF result->>'kind' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'Cross-project intent reuse'; END IF;
    result:=public.record_project_quote_draft(project_a,lead_a,second_id,admin_id,0,50000,'Scope v2');
    IF result->>'kind' IS DISTINCT FROM 'stale' THEN RAISE EXCEPTION 'Concurrent stale writer accepted'; END IF;
    result:=public.record_project_quote_draft(project_a,lead_a,second_id,admin_id,1,50000,'Scope v2');
    IF result IS DISTINCT FROM jsonb_build_object('kind','saved','id',second_id,'version',2)
      THEN RAISE EXCEPTION 'Second version failed'; END IF;
    result:=public.record_project_quote_draft(project_a,lead_a,first_id,admin_id,0,12345,'Scope v1');
    IF result->>'version' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'Lost-response replay after new version failed'; END IF;
    IF (SELECT count(*) FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=project_a)<>2
      OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts WHERE id=first_id
        AND version=1 AND total_minor=12345 AND currency='EUR' AND scope='Scope v1' AND recorded_by=admin_id AND lead_id=lead_a)
      OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts WHERE id=second_id
        AND version=2 AND total_minor=50000 AND scope='Scope v2')
      OR EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=project_b)
    THEN RAISE EXCEPTION 'Unexpected immutable history'; END IF;
    IF EXISTS(SELECT 1 FROM public.project_messages WHERE project_id=project_a)
      OR EXISTS(SELECT 1 FROM public.project_status_events WHERE project_id=project_a)
      OR NOT EXISTS(SELECT 1 FROM public.projects WHERE id=project_a AND status='new'
        AND status_revision=0 AND tracking_revision=0 AND project_value_estimate=999.99)
    THEN RAISE EXCEPTION 'Unexpected existing project or mail side effect'; END IF;
    -- Actual invoker ACL, not only catalog grants.
    BEGIN
      UPDATE eventnexus_billing_private.project_quote_drafts SET total_minor=1 WHERE id=first_id;
      RAISE EXCEPTION 'Direct mutation allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    RESET ROLE;
    RAISE SQLSTATE 'PZ022' USING MESSAGE='PAY-001 quote fixtures rollback';
  EXCEPTION WHEN SQLSTATE 'PZ022' THEN
    RAISE NOTICE 'Quote draft ACL, validation, version/replay, immutable history and isolation verified';
  END;
  IF EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts WHERE id IN (first_id,second_id))
    THEN RAISE EXCEPTION 'Quote fixture escaped rollback'; END IF;
END $$;
