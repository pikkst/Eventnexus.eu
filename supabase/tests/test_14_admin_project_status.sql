-- Local/CI fixture only. Roll back after checking the real Postgres boundary.
DO $$
DECLARE
  admin_id uuid := gen_random_uuid();
  member_id uuid := gen_random_uuid();
  project_id_fixture uuid := gen_random_uuid();
  delivered_id uuid := gen_random_uuid();
  rollback_id uuid := gen_random_uuid();
  r text;
  db_role text;
  fn text := 'public.change_project_status(uuid,integer,text,uuid,boolean,boolean,text)';
BEGIN
  INSERT INTO auth.users (id, email) VALUES
    (admin_id, 'admin-' || admin_id || '@example.test'),
    (member_id, 'member-' || member_id || '@example.test');
  INSERT INTO public.profiles (id, role) VALUES (admin_id, 'admin'), (member_id, 'user');
  INSERT INTO public.projects (id, status) VALUES
    (project_id_fixture, 'new'), (delivered_id, 'delivered'), (rollback_id, 'new');

  FOREACH db_role IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF has_function_privilege(db_role, fn, 'EXECUTE') OR
      has_table_privilege(db_role, 'public.project_status_events', 'SELECT,INSERT,UPDATE,DELETE') THEN
      RAISE EXCEPTION 'Unexpected audit access for %', db_role;
    END IF;
  END LOOP;
  IF has_table_privilege('service_role', 'public.project_status_events', 'UPDATE,DELETE,TRUNCATE') THEN
    RAISE EXCEPTION 'Application can rewrite audit history';
  END IF;

  SET LOCAL ROLE service_role;
  SELECT public.change_project_status(project_id_fixture,0,'reviewed',member_id)->>'kind' INTO r;
  IF r IS DISTINCT FROM 'forbidden' THEN RAISE EXCEPTION 'Member accepted: %', r; END IF;
  SELECT public.change_project_status(project_id_fixture,0,'completed',admin_id)->>'kind' INTO r;
  IF r IS DISTINCT FROM 'invalid_transition' THEN RAISE EXCEPTION 'Illegal transition accepted: %', r; END IF;
  SELECT public.change_project_status(project_id_fixture,0,'rejected',admin_id)->>'kind' INTO r;
  IF r IS DISTINCT FROM 'confirmation_required' THEN RAISE EXCEPTION 'Rejection bypassed confirmation: %', r; END IF;
  SELECT public.change_project_status(delivered_id,0,'in_progress',admin_id,false,false,E'\t \n')->>'kind' INTO r;
  IF r IS DISTINCT FROM 'note_required' THEN RAISE EXCEPTION 'Blank delivery note accepted: %', r; END IF;
  IF EXISTS (SELECT 1 FROM public.project_status_events) THEN RAISE EXCEPTION 'Rejected change emitted an audit event'; END IF;

  SELECT public.change_project_status(project_id_fixture,0,'reviewed',admin_id)->>'kind' INTO r;
  IF r IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'Valid change refused: %', r; END IF;
  SELECT public.change_project_status(project_id_fixture,0,'rejected',admin_id,true)->>'kind' INTO r;
  IF r IS DISTINCT FROM 'stale' THEN RAISE EXCEPTION 'Stale request accepted: %', r; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.projects p JOIN public.project_status_events e
      ON p.id = e.project_id AND p.status_revision = e.revision
    WHERE p.id = project_id_fixture AND p.status = 'reviewed' AND p.status_revision = 1
      AND e.from_status = 'new' AND e.to_status = 'reviewed'
      AND e.admin_user_id = admin_id AND e.changed_at IS NOT NULL AND NOT e.archive_override
  ) THEN RAISE EXCEPTION 'Status and audit do not agree'; END IF;
  SELECT public.change_project_status(project_id_fixture,1,'archived',admin_id,true,true)->>'kind' INTO r;
  IF r IS DISTINCT FROM 'ok' OR NOT EXISTS (
    SELECT 1 FROM public.project_status_events WHERE project_id = project_id_fixture AND revision = 2 AND archive_override
  ) THEN RAISE EXCEPTION 'Archive override was not audited: %', r; END IF;

  -- Inject an audit conflict inside this synthetic transaction. The status
  -- update must be rolled back together with the failed audit insert.
  INSERT INTO public.project_status_events (project_id, revision, from_status, to_status, admin_user_id)
  VALUES (rollback_id, 1, 'new', 'reviewed', admin_id);
  BEGIN
    PERFORM public.change_project_status(rollback_id,0,'reviewed',admin_id);
    RAISE EXCEPTION 'Expected audit insert conflict';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.projects WHERE id = rollback_id AND status = 'new' AND status_revision = 0)
  THEN RAISE EXCEPTION 'Status write survived failed audit insert'; END IF;
  RESET ROLE;
  RAISE SQLSTATE 'PZ014' USING MESSAGE = 'ADM-005 fixture rollback';
EXCEPTION WHEN SQLSTATE 'PZ014' THEN
  RAISE NOTICE 'ADM-005 status, audit, revision, permissions and rollback checks passed';
END $$;
