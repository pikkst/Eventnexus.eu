-- Synthetic fixture only: no route, provider or outbound delivery is invoked.
DO $$
DECLARE
  a uuid := gen_random_uuid();
  lead uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  old_draft uuid := gen_random_uuid();
  fresh uuid := gen_random_uuid();
  next_draft uuid := gen_random_uuid();
  got jsonb;
  sender text := 'eventnexus@example.test';
  recipient text := 'confirmation-client@example.test';
  db_role text;
BEGIN
  BEGIN
    INSERT INTO auth.users (id,email) VALUES (a,'confirmation-admin@example.test');
    INSERT INTO public.profiles (id,role) VALUES (a,'admin');
    INSERT INTO public.project_leads (id,full_name,email,idea_description,project_type)
      VALUES (lead,'Synthetic lead',recipient,'Test only','company_website');
    INSERT INTO public.projects (id,lead_id,status) VALUES (project,lead,'new');
    FOREACH db_role IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_function_privilege(db_role,'public.save_customer_project_message_draft(uuid,uuid,uuid,text,text,text,text)','EXECUTE')
        OR has_function_privilege(db_role,'public.claim_customer_project_message_delivery(uuid,uuid,uuid,text,text,text,text)','EXECUTE')
      THEN RAISE EXCEPTION 'Customer delivery RPC must remain service-role only'; END IF;
    END LOOP;

    SET LOCAL ROLE service_role;
    IF public.save_project_message_draft(project,old_draft,a,'confirmation-admin@example.test','custom','Subject','Body') <> 'saved'
      OR public.save_customer_project_message_draft(project,old_draft,a,'confirmation-admin@example.test','custom','Subject','Body') <> 'conflict'
      OR public.claim_customer_project_message_delivery(project,old_draft,a,sender,recipient,'Subject','Body')->>'kind' IS DISTINCT FROM 'unavailable'
      THEN RAISE EXCEPTION 'Legacy draft was not excluded'; END IF;
    IF public.save_customer_project_message_draft(project,fresh,a,'confirmation-admin@example.test','custom','Subject','Body') <> 'saved'
      OR public.save_customer_project_message_draft(project,fresh,a,'confirmation-admin@example.test','custom','Subject','Body') <> 'saved'
      THEN RAISE EXCEPTION 'New draft did not preserve idempotent save'; END IF;
    IF public.claim_customer_project_message_delivery(project,fresh,a,sender,recipient,'Subject','Different')->>'kind' IS DISTINCT FROM 'confirmation_changed'
      THEN RAISE EXCEPTION 'Changed body was not rejected'; END IF;
    UPDATE public.project_leads SET email='new-confirmation-client@example.test' WHERE id=lead;
    IF public.claim_customer_project_message_delivery(project,fresh,a,sender,recipient,'Subject','Body')->>'kind' IS DISTINCT FROM 'confirmation_changed'
      OR EXISTS(SELECT 1 FROM public.project_message_deliveries WHERE message_id=fresh)
      THEN RAISE EXCEPTION 'Stale confirmation reached the delivery lease'; END IF;
    UPDATE public.project_leads SET email=recipient WHERE id=lead;

    got := public.claim_customer_project_message_delivery(project,fresh,a,sender,recipient,'Subject','Body');
    IF got->>'kind' IS DISTINCT FROM 'claimed' OR got#>>'{message,to}' IS DISTINCT FROM recipient
      OR got#>>'{message,text}' IS DISTINCT FROM 'Body'
      THEN RAISE EXCEPTION 'Confirmed draft did not acquire the lease'; END IF;
    IF public.claim_customer_project_message_delivery(project,fresh,a,sender,recipient,'Subject','Body')->>'kind' IS DISTINCT FROM 'busy'
      THEN RAISE EXCEPTION 'Duplicate claim was allowed'; END IF;
    IF NOT public.settle_project_message_delivery(fresh,(got->>'token')::uuid,'accepted','customer-confirmation-fixture',NULL)
      OR public.claim_customer_project_message_delivery(project,fresh,a,sender,recipient,'Subject','Body')->>'kind' IS DISTINCT FROM 'already_accepted'
      THEN RAISE EXCEPTION 'Accepted message was eligible for another claim'; END IF;

    IF public.save_customer_project_message_draft(project,next_draft,a,'confirmation-admin@example.test','custom','Next','Body') <> 'saved'
      THEN RAISE EXCEPTION 'Second draft setup failed'; END IF;
    got := public.claim_customer_project_message_delivery(project,next_draft,a,sender,recipient,'Next','Body');
    IF NOT public.settle_project_message_delivery(next_draft,(got->>'token')::uuid,'unknown',NULL,'response_uncertain')
      OR public.claim_customer_project_message_delivery(project,next_draft,a,sender,recipient,'Next','Body')->>'kind' IS DISTINCT FROM 'needs_reconciliation'
      THEN RAISE EXCEPTION 'An uncertain attempt could be sent again'; END IF;

    RESET ROLE;
    RAISE SQLSTATE 'PZ018' USING MESSAGE='ADM-006 fixture rollback';
  EXCEPTION WHEN SQLSTATE 'PZ018' THEN
    RAISE NOTICE 'ADM-006 customer confirmation checks passed';
  END;
END $$;
