-- ADM-002: converge on the existing server-only administrative role boundary.
-- Existing profile rows, role values, Auth users and service-role privileges are preserved.
BEGIN;

DO $$
DECLARE
  target text;
  col record;
  pol record;
  fn regprocedure;
BEGIN
  -- admin_users is a historical optional table; do not create it on an environment
  -- that never had it. There are no browser clients of either role directory.
  FOREACH target IN ARRAY ARRAY['profiles', 'admin_users']
  LOOP
    IF to_regclass(format('public.%I', target)) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC, anon, authenticated', target);
    -- Table revocation alone does not remove independent column grants.
    FOR col IN
      SELECT attname FROM pg_attribute
      WHERE attrelid = to_regclass(format('public.%I', target))
        AND attnum > 0 AND NOT attisdropped
    LOOP
      EXECUTE format('REVOKE ALL PRIVILEGES (%I) ON TABLE public.%I FROM PUBLIC, anon, authenticated',
        col.attname, target);
    END LOOP;
    -- The API uses the server's service-role lookup, not an authenticated-table
    -- policy. Remove stale and recursive policies (including live-only names).
    FOR pol IN SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = target
    LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, target);
    END LOOP;
  END LOOP;

  -- Older installations may not have these historical RPCs at all.
  -- Do not recreate them or widen existing access. No public client uses them.
  FOR fn IN SELECT p.oid::regprocedure
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN ('profiles_update', 'profiles_set_role', 'is_admin')
  LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
  END LOOP;
END $$;

-- Existing service-role rights are deliberately not broadened. SELECT is
-- required by both the session middleware and the admin-only messaging RPCs.
GRANT SELECT ON TABLE public.profiles TO service_role;

-- Replace the historical auth.uid()-based trigger (which treated a NULL caller
-- role ambiguously). Only the trusted service role or table owner may change
-- a profile role. This is defense in depth against accidental future grants.
CREATE OR REPLACE FUNCTION public.profiles_prevent_non_admin_role_change()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF OLD.role IS DISTINCT FROM NEW.role AND current_user <> 'service_role'
    AND current_user <> (
      SELECT pg_catalog.pg_get_userbyid(c.relowner)
      FROM pg_catalog.pg_class c WHERE c.oid = 'public.profiles'::pg_catalog.regclass
    )
  THEN
    RAISE EXCEPTION 'Profile role changes require trusted administration' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.profiles_prevent_non_admin_role_change() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_profiles_prevent_non_admin_role_change ON public.profiles;
CREATE TRIGGER trg_profiles_prevent_non_admin_role_change
  BEFORE UPDATE OF role ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.profiles_prevent_non_admin_role_change();

COMMIT;
