-- Synthetic local/CI fixture. All changes roll back.
DO $$
DECLARE
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
  l uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); other uuid:=gen_random_uuid();
  intent uuid:=gen_random_uuid(); result text; role_name text;
  day date:=(now() AT TIME ZONE 'Europe/Tallinn')::date;
  f text:='public.record_manual_project_reply(uuid,uuid,uuid,uuid,text,text,date,text,text)';
BEGIN
  BEGIN
    INSERT INTO auth.users(id,email) VALUES(a,'admin-'||a||'@example.test'),(b,'member-'||b||'@example.test'),(c,'admin-'||c||'@example.test');
    INSERT INTO public.profiles(id,role) VALUES(a,'admin'),(b,'user'),(c,'admin');
    INSERT INTO public.project_leads(id,full_name,email,idea_description,project_type)
      VALUES(l,'Synthetic client','client@example.test','Test only','company_website');
    INSERT INTO public.projects(id,lead_id,status) VALUES(p,l,'new'),(other,NULL,'new');
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_function_privilege(role_name,f,'EXECUTE')
        OR has_table_privilege(role_name,'public.project_manual_replies','SELECT')
        OR has_table_privilege(role_name,'public.project_manual_replies','INSERT')
        OR has_table_privilege(role_name,'public.project_manual_replies','UPDATE')
        OR has_table_privilege(role_name,'public.project_manual_replies','DELETE')
      THEN RAISE EXCEPTION 'Unexpected reply access for %',role_name; END IF;
    END LOOP;
    IF has_table_privilege('service_role','public.project_manual_replies','UPDATE')
      OR has_table_privilege('service_role','public.project_manual_replies','DELETE')
    THEN RAISE EXCEPTION 'Service write broadens to update/delete'; END IF;
    SET LOCAL ROLE service_role;
    result:=public.record_manual_project_reply(p,l,intent,b,'client@example.test','mail@example.test',day,'Reply','Text');
    IF result IS DISTINCT FROM 'forbidden' THEN RAISE EXCEPTION 'Member accepted'; END IF;
    result:=public.record_manual_project_reply(other,l,intent,a,'client@example.test','mail@example.test',day,'Reply','Text');
    IF result IS DISTINCT FROM 'stale' THEN RAISE EXCEPTION 'Unlinked project accepted'; END IF;
    result:=public.record_manual_project_reply(p,l,intent,a,'other@example.test','mail@example.test',day,'Reply','Text');
    IF result IS DISTINCT FROM 'stale' THEN RAISE EXCEPTION 'Unexpected sender accepted'; END IF;
    result:=public.record_manual_project_reply(p,l,intent,a,'client@example.test','mail@example.test',day+1,'Reply','Text');
    IF result IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'Future date accepted'; END IF;
    result:=public.record_manual_project_reply(p,l,intent,a,'client@example.test','mail@example.test',day,'Reply',repeat('x',8001));
    IF result IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'Overlong body accepted'; END IF;
    IF EXISTS(SELECT 1 FROM public.project_manual_replies WHERE id=intent) THEN RAISE EXCEPTION 'Denied requests wrote a record'; END IF;
    FOR i IN 1..2 LOOP
      result:=public.record_manual_project_reply(p,l,intent,a,'client@example.test','mail@example.test',day,'Reply','Text');
      IF result IS DISTINCT FROM 'saved' THEN RAISE EXCEPTION 'Save/replay failed: %',result; END IF;
    END LOOP;
    result:=public.record_manual_project_reply(p,l,intent,c,'client@example.test','mail@example.test',day,'Reply','Text');
    IF result IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'Other admin replay accepted'; END IF;
    result:=public.record_manual_project_reply(p,l,intent,a,'client@example.test','mail@example.test',day,'Reply','Changed text');
    IF result IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'Changed payload accepted'; END IF;
    IF (SELECT count(*) FROM public.project_manual_replies WHERE project_id=p)<>1 OR NOT EXISTS(
      SELECT 1 FROM public.project_manual_replies WHERE id=intent AND project_id=p AND lead_id=l
        AND recorded_by=a AND reported_sender='client@example.test' AND reported_recipient='mail@example.test'
        AND subject='Reply' AND body='Text' AND received_date=day
    ) THEN RAISE EXCEPTION 'Expected one exact manual record'; END IF;
    IF EXISTS(SELECT 1 FROM public.project_messages WHERE project_id=p)
      OR EXISTS(SELECT 1 FROM public.project_status_events WHERE project_id=p)
      OR NOT EXISTS(SELECT 1 FROM public.projects WHERE id=p AND status='new' AND status_revision=0 AND tracking_revision=0)
      THEN RAISE EXCEPTION 'Unexpected outgoing or project side effect'; END IF;
    RESET ROLE;
    RAISE SQLSTATE 'PZ021' USING MESSAGE='ADM-006 manual reply fixture rollback';
  EXCEPTION WHEN SQLSTATE 'PZ021' THEN
    RAISE NOTICE 'Manual-reply ACL, validation, exact record and replay verified';
  END;
  IF EXISTS(SELECT 1 FROM public.project_manual_replies WHERE id=intent) THEN RAISE EXCEPTION 'Fixture escaped rollback'; END IF;
END $$;
