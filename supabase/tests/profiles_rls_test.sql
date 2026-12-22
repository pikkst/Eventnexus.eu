-- ADM-002 server-only role directory regression. All fixture data is rolled back.
DO $$
DECLARE
  member_id uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  caller uuid;
  db_role text;
  privilege text;
  relation regclass;
  col record;
  fn regprocedure;
  current_role_value text;
BEGIN
  BEGIN
    INSERT INTO auth.users (id, email, encrypted_password, created_at, updated_at, aud, role)
    VALUES
      (member_id, 'member-' || member_id || '@example.test', 'test', now(), now(), 'authenticated', 'authenticated'),
      (admin_id, 'admin-' || admin_id || '@example.test', 'test', now(), now(), 'authenticated', 'authenticated');
    INSERT INTO public.profiles (id, role) VALUES (member_id, 'user'), (admin_id, 'admin');

    FOR relation IN SELECT c.oid::regclass FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname IN ('profiles', 'admin_users')
    LOOP
      IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = relation) THEN
        RAISE EXCEPTION 'RLS missing for %', relation;
      END IF;
      IF EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = relation) THEN
        RAISE EXCEPTION 'Unexpected browser policy on %', relation;
      END IF;
      FOREACH db_role IN ARRAY ARRAY['anon', 'authenticated']
      LOOP
        FOREACH privilege IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']
        LOOP
          IF has_table_privilege(db_role, relation, privilege) THEN
            RAISE EXCEPTION 'Unexpected % table grant on % to %', privilege, relation, db_role;
          END IF;
        END LOOP;
        FOR col IN SELECT attnum FROM pg_attribute
          WHERE attrelid = relation AND attnum > 0 AND NOT attisdropped
        LOOP
          FOREACH privilege IN ARRAY ARRAY['SELECT','INSERT','UPDATE','REFERENCES']
          LOOP
            IF has_column_privilege(db_role, relation, col.attnum, privilege) THEN
              RAISE EXCEPTION 'Unexpected % column grant on % to %', privilege, relation, db_role;
            END IF;
          END LOOP;
        END LOOP;
      END LOOP;
    END LOOP;
    FOR fn IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname IN ('profiles_update', 'profiles_set_role', 'is_admin')
    LOOP
      IF has_function_privilege('anon', fn::oid, 'EXECUTE')
        OR has_function_privilege('authenticated', fn::oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'Legacy profile RPC remains public: %', fn;
      END IF;
    END LOOP;

    SET LOCAL ROLE anon;
    BEGIN
      PERFORM role FROM public.profiles WHERE id = admin_id;
      RAISE EXCEPTION 'Anonymous profile read succeeded';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RESET ROLE;

    -- Even an authenticated admin JWT is not a trusted backend database role.
    FOREACH caller IN ARRAY ARRAY[member_id, admin_id]
    LOOP
      PERFORM set_config('request.jwt.claims', json_build_object('sub', caller)::text, true);
      SET LOCAL ROLE authenticated;
      BEGIN
        PERFORM role FROM public.profiles WHERE id = caller;
        RAISE EXCEPTION 'Direct own-profile read succeeded';
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      END;
      BEGIN
        UPDATE public.profiles SET role = 'admin' WHERE id = member_id;
        RAISE EXCEPTION 'Direct promotion succeeded';
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      END;
      BEGIN
        UPDATE public.profiles SET role = 'user' WHERE id = admin_id;
        RAISE EXCEPTION 'Direct admin demotion succeeded';
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      END;
      BEGIN
        UPDATE public.profiles SET full_name = 'untrusted' WHERE id = caller;
        RAISE EXCEPTION 'Direct profile mutation succeeded';
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      END;
      IF to_regprocedure('public.profiles_set_role(uuid,text)') IS NOT NULL THEN
        BEGIN
          PERFORM public.profiles_set_role(member_id, 'admin');
          RAISE EXCEPTION 'Direct legacy role RPC succeeded';
        EXCEPTION WHEN insufficient_privilege THEN NULL;
        END;
      END IF;
      RESET ROLE;
    END LOOP;
    PERFORM set_config('request.jwt.claims', '{}', true);

    SET LOCAL ROLE service_role;
    SELECT role INTO current_role_value FROM public.profiles WHERE id = admin_id;
    IF current_role_value IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Server admin lookup failed'; END IF;
    SELECT role INTO current_role_value FROM public.profiles WHERE id = member_id;
    IF current_role_value IS DISTINCT FROM 'user' THEN RAISE EXCEPTION 'Server non-admin lookup failed'; END IF;
    RESET ROLE;

    -- Deliberately simulate a future mistaken grant/policy inside a rolled-back
    -- subtransaction. The independent invoker trigger must still reject promotion.
    BEGIN
      GRANT SELECT(id, role), UPDATE(role) ON public.profiles TO authenticated;
      CREATE POLICY adm002_test_mistaken_access ON public.profiles FOR ALL
        TO authenticated USING (true) WITH CHECK (true);
      SET LOCAL ROLE authenticated;
      BEGIN
        UPDATE public.profiles SET role = 'admin' WHERE id = member_id;
        RAISE EXCEPTION 'Role trigger allowed direct promotion despite mistaken grant';
      EXCEPTION WHEN insufficient_privilege THEN
        IF SQLERRM <> 'Profile role changes require trusted administration' THEN
          RAISE EXCEPTION 'Expected the independent role trigger, got: %', SQLERRM;
        END IF;
      END;
      RESET ROLE;
      RAISE SQLSTATE 'PZ003' USING MESSAGE = 'Mistaken ACL fixture rollback';
    EXCEPTION WHEN SQLSTATE 'PZ003' THEN NULL;
    END;

    -- Owner-controlled role administration remains available, without a fake JWT.
    UPDATE public.profiles SET role = 'admin' WHERE id = member_id;
    IF (SELECT role FROM public.profiles WHERE id = member_id) IS DISTINCT FROM 'admin'
      THEN RAISE EXCEPTION 'Trusted role administration failed'; END IF;
    UPDATE public.profiles SET role = 'user' WHERE id = member_id;
    IF (SELECT role FROM public.profiles WHERE id = member_id) IS DISTINCT FROM 'user'
      THEN RAISE EXCEPTION 'Trusted role restoration failed'; END IF;

    RAISE SQLSTATE 'PZ002' USING MESSAGE = 'ADM-002 fixture rollback';
  EXCEPTION WHEN SQLSTATE 'PZ002' THEN
    RAISE NOTICE 'ADM-002 server-only profile access passed';
  END;
END $$;
