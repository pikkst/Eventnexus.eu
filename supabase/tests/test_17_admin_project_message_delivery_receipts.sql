-- Local/CI fixture; deliberately roll back after a passing test.
DO $$
DECLARE
  a uuid := gen_random_uuid();
  lead uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  draft uuid := gen_random_uuid();
  provider uuid := gen_random_uuid();
  unrelated uuid := gen_random_uuid();
  prefix text := 'receipt-fixture-' || gen_random_uuid()::text;
  recipient text := 'receipt-client@example.test';
  at timestamptz;
  token uuid;
  db_role text;
BEGIN
  BEGIN
    INSERT INTO auth.users (id,email) VALUES (a,'receipt-admin@example.test');
    INSERT INTO public.profiles (id,role) VALUES (a,'admin');
    INSERT INTO public.project_leads (id,full_name,email,idea_description,project_type)
      VALUES (lead,'Synthetic lead',recipient,'Test only','company_website');
    INSERT INTO public.projects (id,lead_id,status) VALUES (project,lead,'new');
    FOREACH db_role IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_function_privilege(db_role,'public.record_project_message_delivery_receipt(text,uuid,text,text,timestamptz)','EXECUTE')
        OR has_table_privilege(db_role,'public.project_message_delivery_receipts','SELECT,INSERT,UPDATE,DELETE')
      THEN RAISE EXCEPTION 'Unexpected receipt access for %',db_role; END IF;
    END LOOP;

    SET LOCAL ROLE service_role;
    IF public.save_project_message_draft(project,draft,a,'receipt-admin@example.test','custom','Test subject','Test body') IS DISTINCT FROM 'saved'
      THEN RAISE EXCEPTION 'Draft setup failed'; END IF;
    token := (public.claim_project_message_delivery(project,draft,a,'eventnexus@example.test')->>'token')::uuid;
    at := clock_timestamp();
    IF token IS NULL THEN RAISE EXCEPTION 'Claim setup failed'; END IF;

    IF public.record_project_message_delivery_receipt(prefix||'-first',provider,recipient,'delivered',at) IS DISTINCT FROM 'retry'
      OR EXISTS (SELECT 1 FROM public.webhook_events WHERE id=prefix||'-first')
      OR EXISTS (SELECT 1 FROM public.project_message_delivery_receipts WHERE message_id=draft)
      THEN RAISE EXCEPTION 'Early receipt consumed or misattributed'; END IF;
    IF NOT public.settle_project_message_delivery(draft,token,'accepted',provider::text,NULL)
      THEN RAISE EXCEPTION 'Settlement failed'; END IF;
    IF public.record_project_message_delivery_receipt(prefix||'-wrong-to',provider,'wrong@example.test','delivered',at) IS DISTINCT FROM 'ignored'
      OR public.record_project_message_delivery_receipt(prefix||'-wrong-id',unrelated,recipient,'delivered',at) IS DISTINCT FROM 'ignored'
      OR public.record_project_message_delivery_receipt(prefix||'-old-time',provider,recipient,'delivered',at - interval '1 minute') IS DISTINCT FROM 'ignored'
      THEN RAISE EXCEPTION 'Non-matching receipt accepted'; END IF;
    IF public.record_project_message_delivery_receipt(prefix||'-first',provider,recipient,'delivered',at) IS DISTINCT FROM 'recorded'
      THEN RAISE EXCEPTION 'Retried receipt did not settle'; END IF;
    IF public.record_project_message_delivery_receipt(prefix||'-first',provider,recipient,'failed',at + interval '1 minute') IS DISTINCT FROM 'duplicate'
      THEN RAISE EXCEPTION 'Duplicate changed state'; END IF;
    PERFORM public.record_project_message_delivery_receipt(prefix||'-older',provider,recipient,'bounced',at - interval '1 microsecond');
    IF NOT EXISTS (SELECT 1 FROM public.project_message_delivery_receipts WHERE message_id=draft AND state='delivered' AND occurred_at=at)
      THEN RAISE EXCEPTION 'Older receipt replaced newer receipt'; END IF;
    PERFORM public.record_project_message_delivery_receipt(prefix||'-tie',provider,recipient,'bounced',at);
    IF NOT EXISTS (SELECT 1 FROM public.project_message_delivery_receipts WHERE message_id=draft AND state='bounced' AND occurred_at=at)
      THEN RAISE EXCEPTION 'Equal timestamp precedence failed'; END IF;
    PERFORM public.record_project_message_delivery_receipt(prefix||'-complaint',provider,recipient,'complained',at + interval '1 second');
    PERFORM public.record_project_message_delivery_receipt(prefix||'-latest',provider,recipient,'delivered',at + interval '2 seconds');
    IF NOT EXISTS (SELECT 1 FROM public.project_message_delivery_receipts WHERE message_id=draft AND state='complained')
      OR NOT EXISTS (SELECT 1 FROM public.project_message_deliveries WHERE message_id=draft AND state='accepted')
      THEN RAISE EXCEPTION 'Complaint lost or transport state changed'; END IF;

    RAISE EXCEPTION 'Success' USING ERRCODE='PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN
    RAISE NOTICE 'Project message receipt fixture passed';
  END;
END $$;
