-- Local upgrade verification only; the rows are synthetic and the database disposable.
DO $$
DECLARE
  a uuid := '00000000-0000-4000-8000-000000000001';
  u uuid := '00000000-0000-4000-8000-000000000002';
  project uuid := '00000000-0000-4000-8000-000000000004';
  draft uuid := '00000000-0000-4000-8000-000000000005';
BEGIN
  IF to_regclass('public.admin_users') IS NOT NULL OR to_regprocedure('public.is_admin()') IS NOT NULL
    THEN RAISE EXCEPTION 'Optional legacy objects were recreated'; END IF;
  SET LOCAL ROLE service_role;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=a AND role='admin' AND full_name='Upgrade admin')
    OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=u AND role='user' AND full_name='Upgrade member')
    THEN RAISE EXCEPTION 'Historical profile or role changed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.projects WHERE id=project AND status='reviewed' AND status_revision=0)
    THEN RAISE EXCEPTION 'Historical project changed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.project_messages WHERE id=draft AND subject='Historic subject' AND body='Historic body' AND NOT customer_delivery_eligible)
    THEN RAISE EXCEPTION 'Historical draft changed or became send eligible'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.project_message_deliveries WHERE message_id=draft AND state='accepted' AND provider_id='00000000-0000-4000-8000-000000000006')
    THEN RAISE EXCEPTION 'Historical delivery changed'; END IF;
  IF EXISTS (SELECT 1 FROM public.project_message_delivery_receipts WHERE message_id=draft)
    THEN RAISE EXCEPTION 'Migration invented delivery proof'; END IF;
  IF public.claim_customer_project_message_delivery(project,draft,a,'eventnexus@example.test','upgrade-member@example.test','Historic subject','Historic body')->>'kind' IS DISTINCT FROM 'unavailable'
    THEN RAISE EXCEPTION 'Historical draft could be sent again'; END IF;
  RESET ROLE;
  RAISE NOTICE 'Modeled legacy upgrade preserved profiles, project, message and acceptance; old draft is ineligible';
END $$;
