-- Synthetic local/CI fixture; deliberately roll back after a passing test.
DO $$
DECLARE
  actor uuid := gen_random_uuid();
  viewer uuid := gen_random_uuid();
  lead uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  unrelated uuid := gen_random_uuid();
  intent uuid := gen_random_uuid();
  reply text;
  db_role text;
  sender text := 'draft-admin@example.test';
  fn text := 'public.save_project_message_draft(uuid,uuid,uuid,text,text,text,text)';
BEGIN
  BEGIN
    INSERT INTO auth.users (id,email) VALUES (actor, sender), (viewer,'draft-viewer@example.test');
    INSERT INTO public.profiles (id,role) VALUES (actor,'admin'), (viewer,'user');
    INSERT INTO public.project_leads (id,full_name,email,idea_description,project_type)
      VALUES (lead,'Synthetic lead','draft-client@example.test','Test only','company_website');
    INSERT INTO public.projects (id,lead_id,status)
      VALUES (project,lead,'new'), (unrelated,NULL,'new');

    FOREACH db_role IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_function_privilege(db_role,fn,'EXECUTE') THEN RAISE EXCEPTION 'Unexpected EXECUTE for %',db_role; END IF;
    END LOOP;

    SET LOCAL ROLE service_role;
    reply := public.save_project_message_draft(project,intent,viewer,sender,'custom','Hello','Body');
    IF reply IS DISTINCT FROM 'forbidden' THEN RAISE EXCEPTION 'Viewer accepted: %',reply; END IF;
    reply := public.save_project_message_draft(unrelated,intent,actor,sender,'custom','Hello','Body');
    IF reply IS DISTINCT FROM 'missing_recipient' THEN RAISE EXCEPTION 'Unlinked project accepted: %',reply; END IF;
    reply := public.save_project_message_draft(project,intent,actor,sender,'custom','Hello',repeat('x',8001));
    IF reply IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'Invalid body accepted: %',reply; END IF;
    IF EXISTS (SELECT 1 FROM public.project_messages WHERE id=intent) THEN RAISE EXCEPTION 'Denied requests wrote a draft'; END IF;

    FOR i IN 1..2 LOOP
      reply := public.save_project_message_draft(project,intent,actor,sender,'custom','Hello','Body');
      IF reply IS DISTINCT FROM 'saved' THEN RAISE EXCEPTION 'Save/replay failed: %',reply; END IF;
    END LOOP;
    reply := public.save_project_message_draft(project,intent,actor,sender,'custom','Hello','Changed body');
    IF reply IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'Intent payload changed: %',reply; END IF;
    IF (SELECT count(*) FROM public.project_messages WHERE project_id=project) <> 1
      OR NOT EXISTS (
        SELECT 1 FROM public.project_messages
        WHERE id=intent AND project_id=project AND draft_admin_id=actor AND draft_lead_id=lead
          AND sender_email=sender AND subject='Hello' AND body='Body'
          AND NOT sent_via_email AND email_sent_at IS NULL AND email_error IS NULL
      ) THEN RAISE EXCEPTION 'Expected one exact unsent draft'; END IF;
    RESET ROLE;
    RAISE SQLSTATE 'PZ015' USING MESSAGE = 'ADM-006 fixture rollback';
  EXCEPTION WHEN SQLSTATE 'PZ015' THEN
    RAISE NOTICE 'ADM-006 draft tests passed';
  END;
END $$;