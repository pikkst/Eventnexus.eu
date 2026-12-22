-- Local CI only. No persisted fixtures, no provider work.
DO $$
DECLARE
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); p uuid:=gen_random_uuid();
  outcome text; role_name text;
BEGIN
  BEGIN
    INSERT INTO auth.users(id,email) VALUES(a,'admin-'||a||'@example.test'),(b,'member-'||b||'@example.test');
    INSERT INTO public.profiles(id,role) VALUES(a,'admin'),(b,'user');
    INSERT INTO public.projects(id,status) VALUES(p,'new');
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_function_privilege(role_name,'public.update_project_tracking(uuid,integer,uuid,text,integer,text,date,uuid,numeric)','EXECUTE') OR
        has_table_privilege(role_name,'public.projects','UPDATE') THEN
        RAISE EXCEPTION 'Unexpected tracking access for %',role_name;
      END IF;
    END LOOP;
    SET LOCAL ROLE service_role;
    SELECT public.update_project_tracking(p,0,b,'note',10,'next',null,null,null)->>'kind' INTO outcome;
    IF outcome IS DISTINCT FROM 'forbidden' THEN RAISE EXCEPTION 'Member accepted'; END IF;
    SELECT public.update_project_tracking(p,0,a,'note',101,'next',null,null,null)->>'kind' INTO outcome;
    IF outcome IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'Score accepted'; END IF;
    SELECT public.update_project_tracking(p,0,a,'note',10,'next',null,b,null)->>'kind' INTO outcome;
    IF outcome IS DISTINCT FROM 'invalid_assignee' THEN RAISE EXCEPTION 'Member assigned'; END IF;
    SELECT public.update_project_tracking(p,0,a,'note',10,'next',null,null,-1)->>'kind' INTO outcome;
    IF outcome IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'Negative price accepted'; END IF;
    SELECT public.update_project_tracking(p,0,a,'note',10,'next',null,null,1.001)->>'kind' INTO outcome;
    IF outcome IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'Excess decimals accepted'; END IF;
    SELECT public.update_project_tracking(p,0,a,'note',10,'next',DATE '2027-01-03',a,1200.15)->>'kind' INTO outcome;
    IF outcome IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'Valid edit rejected: %',outcome; END IF;
    SELECT public.update_project_tracking(p,0,a,'overwrite',11,null,null,null,null)->>'kind' INTO outcome;
    IF outcome IS DISTINCT FROM 'stale' THEN RAISE EXCEPTION 'Stale write accepted'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.projects WHERE id=p AND tracking_revision=1 AND admin_notes='note'
      AND lead_score=10 AND next_action='next' AND follow_up_date=DATE '2027-01-03'
      AND assigned_admin_id=a AND project_value_estimate=1200.15 AND status='new' AND status_revision=0)
      THEN RAISE EXCEPTION 'Saved fields or status incorrect'; END IF;
    IF EXISTS (SELECT 1 FROM public.project_messages WHERE project_id=p)
      OR EXISTS(SELECT 1 FROM public.project_status_events WHERE project_id=p)
      THEN RAISE EXCEPTION 'Unexpected mail or status side effect'; END IF;
    SELECT public.update_project_tracking(p,1,a,null,0,null,null,null,null)->>'kind' INTO outcome;
    IF outcome IS DISTINCT FROM 'ok' OR NOT EXISTS(SELECT 1 FROM public.projects WHERE id=p AND tracking_revision=2
      AND admin_notes IS NULL AND next_action IS NULL AND follow_up_date IS NULL AND assigned_admin_id IS NULL AND project_value_estimate IS NULL)
      THEN RAISE EXCEPTION 'Clear failed'; END IF;
    RESET ROLE;
    RAISE SQLSTATE 'PZ020' USING MESSAGE='ADM-005 tracking fixture rollback';
  EXCEPTION WHEN SQLSTATE 'PZ020' THEN
    RAISE NOTICE 'Tracking ACL, validation, revision and persistence verified';
  END;
  IF EXISTS(SELECT 1 FROM public.projects WHERE id=p) THEN RAISE EXCEPTION 'Fixture escaped rollback'; END IF;
END $$;
