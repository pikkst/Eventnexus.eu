-- Local/CI fixture; deliberately roll back after a passing test.
DO $$
DECLARE
  a uuid := gen_random_uuid();
  u uuid := gen_random_uuid();
  lead uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  draft uuid := gen_random_uuid();
  draft2 uuid := gen_random_uuid();
  got jsonb;
  token uuid;
  newer uuid;
  db_role text;
  sender text := 'eventnexus@example.test';
BEGIN
  BEGIN
    INSERT INTO auth.users (id,email) VALUES (a,'lease-admin@example.test'),(u,'lease-user@example.test');
    INSERT INTO public.profiles (id,role) VALUES (a,'admin'),(u,'user');
    INSERT INTO public.project_leads (id,full_name,email,idea_description,project_type)
      VALUES (lead,'Synthetic lead','lease-client@example.test','Test only','company_website');
    INSERT INTO public.projects (id,lead_id,status) VALUES (project,lead,'new');
    FOREACH db_role IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_function_privilege(db_role,'public.claim_project_message_delivery(uuid,uuid,uuid,text)','EXECUTE')
        OR has_function_privilege(db_role,'public.settle_project_message_delivery(uuid,uuid,text,text,text)','EXECUTE')
        OR has_table_privilege(db_role,'public.project_message_deliveries','SELECT,INSERT,UPDATE,DELETE')
      THEN RAISE EXCEPTION 'Unexpected delivery access for %',db_role; END IF;
    END LOOP;
    SET LOCAL ROLE service_role;
    IF public.save_project_message_draft(project,draft,a,'lease-admin@example.test','custom','Test subject','Frozen body') IS DISTINCT FROM 'saved'
      OR public.save_project_message_draft(project,draft2,a,'lease-admin@example.test','custom','Test subject 2','Frozen body 2') IS DISTINCT FROM 'saved'
      THEN RAISE EXCEPTION 'Synthetic draft setup failed'; END IF;

    got := public.claim_project_message_delivery(project,draft,u,sender);
    IF got->>'kind' IS DISTINCT FROM 'unavailable' THEN RAISE EXCEPTION 'Non-admin claimed a draft'; END IF;
    got := public.claim_project_message_delivery(project,draft,a,sender);
    token := (got->>'token')::uuid;
    IF got->>'kind' IS DISTINCT FROM 'claimed' OR token IS NULL
      OR got#>>'{message,to}' IS DISTINCT FROM 'lease-client@example.test'
      OR got#>>'{message,text}' IS DISTINCT FROM 'Frozen body'
      OR got->>'previouslyUncertain' IS DISTINCT FROM 'false'
      THEN RAISE EXCEPTION 'First claim failed: %',got; END IF;
    IF public.claim_project_message_delivery(project,draft,a,sender)->>'kind' IS DISTINCT FROM 'busy'
      THEN RAISE EXCEPTION 'Duplicate claim accepted'; END IF;
    IF public.settle_project_message_delivery(draft,gen_random_uuid(),'accepted','provider-fixture-1',NULL)
      THEN RAISE EXCEPTION 'Unrelated token settled the claim'; END IF;

    UPDATE public.project_message_deliveries SET claim_until=clock_timestamp()-interval '1 second' WHERE message_id=draft;
    IF public.settle_project_message_delivery(draft,token,'accepted','provider-fixture-1',NULL)
      THEN RAISE EXCEPTION 'Expired token settled the claim'; END IF;
    got := public.claim_project_message_delivery(project,draft,a,sender);
    newer := (got->>'token')::uuid;
    IF newer IS NULL OR newer=token OR got->>'previouslyUncertain' IS DISTINCT FROM 'true'
      OR got#>>'{message,to}' IS DISTINCT FROM 'lease-client@example.test'
      OR got#>>'{message,text}' IS DISTINCT FROM 'Frozen body'
      THEN RAISE EXCEPTION 'Reclaim failed: %',got; END IF;
    IF NOT public.settle_project_message_delivery(draft,newer,'accepted','provider-fixture-1',NULL)
      THEN RAISE EXCEPTION 'Acceptance not recorded'; END IF;
    IF public.claim_project_message_delivery(project,draft,a,sender)->>'kind' IS DISTINCT FROM 'already_accepted'
      OR NOT EXISTS (SELECT 1 FROM public.project_messages WHERE id=draft AND NOT sent_via_email AND email_sent_at IS NULL)
      THEN RAISE EXCEPTION 'Acceptance allowed a repeat or marked delivered'; END IF;

    got := public.claim_project_message_delivery(project,draft2,a,sender);
    IF NOT public.settle_project_message_delivery(draft2,(got->>'token')::uuid,'unknown',NULL,'response_uncertain')
      THEN RAISE EXCEPTION 'Unknown state not recorded'; END IF;
    UPDATE public.project_leads SET email='changed@example.test' WHERE id=lead;
    IF public.claim_project_message_delivery(project,draft2,a,sender)->>'kind' IS DISTINCT FROM 'needs_reconciliation'
      THEN RAISE EXCEPTION 'Changed recipient could be replayed'; END IF;
    UPDATE public.project_leads SET email='lease-client@example.test' WHERE id=lead;
    UPDATE public.project_message_deliveries SET first_attempt_at=clock_timestamp()-interval '23 hours' WHERE message_id=draft2;
    IF public.claim_project_message_delivery(project,draft2,a,sender)->>'kind' IS DISTINCT FROM 'needs_reconciliation'
      THEN RAISE EXCEPTION 'Old intent could be replayed'; END IF;
    RESET ROLE;
    RAISE SQLSTATE 'PZ016' USING MESSAGE='ADM-006 fixture rollback';
  EXCEPTION WHEN SQLSTATE 'PZ016' THEN
    RAISE NOTICE 'ADM-006 delivery lease checks passed';
  END;
END $$;