-- LOCAL DISPOSABLE DATABASE ONLY. Model observed legacy profile RLS and the
-- historical draft/lease schema; exercise optional-table/RPC absence and a
-- hypothetical extra column grant. Never run this fixture against production.
BEGIN;
DROP TABLE public.admin_users;
DROP POLICY profiles_select_own ON public.profiles;
DROP POLICY profiles_admin_select_all ON public.profiles;
DROP POLICY profiles_admin_update_all ON public.profiles;
DROP TRIGGER trg_profiles_prevent_non_admin_role_change ON public.profiles;
DROP FUNCTION public.profiles_prevent_non_admin_role_change();
DROP FUNCTION public.is_admin();
DROP FUNCTION public.profiles_update(text,text);
DROP FUNCTION public.profiles_set_role(uuid,text);

CREATE POLICY profiles_select_own ON public.profiles FOR SELECT TO authenticated
  USING (auth.uid() = id);
CREATE POLICY profiles_update_own ON public.profiles FOR UPDATE TO authenticated
  USING (auth.uid() = id);
CREATE POLICY profiles_admin_select_all ON public.profiles FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin'));
CREATE POLICY profiles_admin_update_all ON public.profiles FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin'));
REVOKE ALL ON public.profiles FROM PUBLIC, anon, authenticated;
-- Deliberate additional adversarial grant, not an assertion about production.
GRANT SELECT(role), UPDATE(role) ON public.profiles TO authenticated;

INSERT INTO auth.users (id, email) VALUES
 ('00000000-0000-4000-8000-000000000001', 'upgrade-admin@example.test'),
 ('00000000-0000-4000-8000-000000000002', 'upgrade-member@example.test');
INSERT INTO public.profiles (id, role, full_name) VALUES
 ('00000000-0000-4000-8000-000000000001','admin','Upgrade admin'),
 ('00000000-0000-4000-8000-000000000002','user','Upgrade member');
INSERT INTO public.project_leads (id, full_name, email, idea_description, project_type)
 VALUES ('00000000-0000-4000-8000-000000000003','Upgrade lead','upgrade-member@example.test','Synthetic upgrade','company_website');
INSERT INTO public.projects (id,lead_id,status)
 VALUES ('00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000003','reviewed');

DO $$
DECLARE
  token uuid;
  a uuid := '00000000-0000-4000-8000-000000000001';
  project uuid := '00000000-0000-4000-8000-000000000004';
  draft uuid := '00000000-0000-4000-8000-000000000005';
BEGIN
  SET LOCAL ROLE service_role;
  IF public.save_project_message_draft(project,draft,a,'upgrade-admin@example.test','custom','Historic subject','Historic body') IS DISTINCT FROM 'saved'
    THEN RAISE EXCEPTION 'Historical draft fixture failed'; END IF;
  token := (public.claim_project_message_delivery(project,draft,a,'eventnexus@example.test')->>'token')::uuid;
  IF token IS NULL OR NOT public.settle_project_message_delivery(draft,token,'accepted','00000000-0000-4000-8000-000000000006',NULL)
    THEN RAISE EXCEPTION 'Historical fake acceptance fixture failed'; END IF;
  RESET ROLE;
END $$;
COMMIT;
