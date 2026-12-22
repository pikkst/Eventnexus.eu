-- One prepared DO statement; deliberate inner rollback; no real records or requests.
DO $$
DECLARE
  item uuid := gen_random_uuid();
  db_role text;
  result text;
BEGIN
  BEGIN
    FOREACH db_role IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_table_privilege(db_role,'public.inbound_mail_review','SELECT')
         OR has_table_privilege(db_role,'public.inbound_mail_review','INSERT')
         OR has_table_privilege(db_role,'public.inbound_mail_review','UPDATE')
         OR has_table_privilege(db_role,'public.inbound_mail_review','DELETE')
         OR has_function_privilege(db_role,'public.record_inbound_mail_review(uuid,text,text,text,timestamptz)','EXECUTE')
      THEN RAISE EXCEPTION 'Unexpected inbound privilege: %', db_role; END IF;
    END LOOP;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.inbound_mail_review'::regclass)
      THEN RAISE EXCEPTION 'RLS missing'; END IF;
    IF has_table_privilege('service_role','public.inbound_mail_review','UPDATE')
       OR has_table_privilege('service_role','public.inbound_mail_review','DELETE')
      THEN RAISE EXCEPTION 'Mutation privilege too broad'; END IF;
    SET LOCAL ROLE service_role;
    SELECT public.record_inbound_mail_review(item,'client@example.test','admin@example.test','Original',now()) INTO result;
    IF result IS DISTINCT FROM 'recorded' THEN RAISE EXCEPTION 'Initial insertion failed'; END IF;
    SELECT public.record_inbound_mail_review(item,'client@example.test','admin@example.test','Original',now()) INTO result;
    IF result IS DISTINCT FROM 'duplicate' THEN RAISE EXCEPTION 'Replay not deduplicated'; END IF;
    SELECT public.record_inbound_mail_review(item,'other@example.test','other@example.test','Modified',now()) INTO result;
    IF result IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'Conflicting replay acknowledged'; END IF;
    IF (SELECT count(*) FROM public.inbound_mail_review WHERE provider_id=item AND subject='Original' AND recipient='admin@example.test') <> 1
      THEN RAISE EXCEPTION 'Replay changed metadata'; END IF;
    BEGIN
      PERFORM public.record_inbound_mail_review(gen_random_uuid(),'a@example.test','admin@example.test',repeat('x',513),now());
      RAISE EXCEPTION 'Oversized metadata accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    RESET ROLE;
    RAISE SQLSTATE 'PZ019' USING MESSAGE='ADM-006 inbound fixture rollback';
  EXCEPTION WHEN SQLSTATE 'PZ019' THEN
    RAISE NOTICE 'Inbound review fixture checks passed';
  END;
  IF EXISTS (SELECT 1 FROM public.inbound_mail_review WHERE provider_id=item) THEN
    RAISE EXCEPTION 'Fixture escaped rollback';
  END IF;
END $$;
