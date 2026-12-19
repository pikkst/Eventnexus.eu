-- CI only: all data is synthetic. Roll the fixture back in a subtransaction.
DO $$
DECLARE
  fixture_lead uuid := gen_random_uuid();
  fixture_project uuid := gen_random_uuid();
  fixture_message uuid := gen_random_uuid();
  db_role text;
  relation regclass;
  privilege text;
BEGIN
  BEGIN
    SET LOCAL ROLE service_role;

    INSERT INTO public.project_leads (id, full_name, email, idea_description, project_type)
    VALUES (fixture_lead, 'Synthetic lead', 'admin-schema@example.test', 'Local test only', 'company_website');

    INSERT INTO public.projects (id, lead_id, status, updated_at)
    VALUES (fixture_project, fixture_lead, 'new', '2000-01-01'::timestamptz);

    INSERT INTO public.project_messages (id, project_id, sender_email, subject, body, updated_at)
    VALUES (fixture_message, fixture_project, 'admin-schema@example.test', 'Example', 'Local test only', '2000-01-01'::timestamptz);

    UPDATE public.projects SET status = 'reviewed' WHERE id = fixture_project;
    UPDATE public.project_messages SET subject = 'Updated example' WHERE id = fixture_message;

    IF NOT EXISTS (
      SELECT 1
      FROM public.project_leads l
      JOIN public.projects p ON p.lead_id = l.id AND p.id = fixture_project
      JOIN public.project_messages m ON m.project_id = p.id AND m.id = fixture_message
      WHERE l.id = fixture_lead AND p.status = 'reviewed' AND m.subject = 'Updated example'
        AND p.updated_at > '2000-01-01' AND m.updated_at > '2000-01-01'
    ) THEN
      RAISE EXCEPTION 'Service-role access or update triggers failed';
    END IF;

    RESET ROLE;

    FOREACH relation IN ARRAY ARRAY['public.projects'::regclass, 'public.project_messages'::regclass]
    LOOP
      IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = relation) THEN
        RAISE EXCEPTION 'RLS missing for %', relation;
      END IF;

      FOREACH db_role IN ARRAY ARRAY['anon', 'authenticated']
      LOOP
        FOREACH privilege IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']
        LOOP
          IF has_table_privilege(db_role, relation, privilege) THEN
            RAISE EXCEPTION 'Unexpected % grant on % to %', privilege, relation, db_role;
          END IF;
        END LOOP;

        EXECUTE format('SET LOCAL ROLE %I', db_role);
        BEGIN
          EXECUTE format('SELECT 1 FROM %s LIMIT 1', relation);
          RAISE EXCEPTION '% could access %', db_role, relation;
        EXCEPTION WHEN insufficient_privilege THEN
          NULL;
        END;
        RESET ROLE;
      END LOOP;
    END LOOP;

    SET LOCAL ROLE service_role;

    DELETE FROM public.projects WHERE id = fixture_project;
    IF EXISTS (SELECT 1 FROM public.project_messages WHERE id = fixture_message) THEN
      RAISE EXCEPTION 'Project message cascade failed';
    END IF;

    RESET ROLE;

    -- Force a rollback of only the successful fixture, not a real test failure.
    RAISE SQLSTATE 'PZ007' USING MESSAGE = 'ADM-007 fixture rollback';
  EXCEPTION WHEN SQLSTATE 'PZ007' THEN
    RAISE NOTICE 'ADM-007 schema/role checks passed';
  END;
END $$;
