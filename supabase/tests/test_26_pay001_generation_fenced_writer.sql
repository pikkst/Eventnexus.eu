-- Rollback-only in the runner-owned empty local database after actual migration.
DO $$
DECLARE
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); member uuid:=gen_random_uuid();
  p uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); g uuid:=gen_random_uuid();
  p2 uuid:=gen_random_uuid(); l2 uuid:=gen_random_uuid(); g2 uuid:=gen_random_uuid();
  old_project uuid:=gen_random_uuid(); old_lead uuid:=gen_random_uuid(); old_gen uuid:=gen_random_uuid(); old_draft uuid:=gen_random_uuid();
  token uuid; old uuid; second uuid; late uuid; result jsonb; role_name text; tbl text; fn text;
  cutoff timestamptz:='2001-01-01T00:00:00Z';
  mint_fn text:='public.mint_project_quote_draft_intent(uuid,uuid,uuid,integer)';
  save_fn text:='public.save_fenced_project_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)';
  private_mint text:='eventnexus_billing_private.mint_quote_draft_intent(uuid,uuid,uuid,integer)';
  private_save text:='eventnexus_billing_private.save_fenced_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)';
  legacy_pub text:='public.record_project_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)';
  legacy_priv text:='eventnexus_billing_private.record_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)';
BEGIN
  IF current_setting('eventnexus.disposable_quote_purge_proof',true) IS DISTINCT FROM '1'
    OR EXISTS(SELECT 1 FROM public.project_leads)
    OR EXISTS(SELECT 1 FROM public.projects)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_admission)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_attestation)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_write_pending)
    OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_activation WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_write_activation WHERE singleton AND NOT enabled)
  THEN RAISE EXCEPTION 'Requires empty opted-in disposable database with both gates off'; END IF;
  BEGIN
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
      IF has_function_privilege(role_name,legacy_pub,'EXECUTE')
        OR has_function_privilege(role_name,legacy_priv,'EXECUTE')
        OR has_function_privilege(role_name,'eventnexus_billing_private.lock_quote_write_binding(uuid,uuid,uuid)','EXECUTE')
        OR has_function_privilege(role_name,'eventnexus_billing_private.quote_write_history_ready(uuid,uuid,uuid,boolean)','EXECUTE')
      THEN RAISE EXCEPTION 'Legacy or internal helper remains exposed'; END IF;
      FOREACH tbl IN ARRAY ARRAY['quote_write_activation','quote_write_pending','quote_read_attestation','quote_read_admission'] LOOP
        IF has_table_privilege(role_name,'eventnexus_billing_private.'||tbl,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
        THEN RAISE EXCEPTION 'Private write control table exposed'; END IF;
      END LOOP;
      FOREACH fn IN ARRAY ARRAY[mint_fn,save_fn,private_mint,private_save] LOOP
        IF has_function_privilege(role_name,fn,'EXECUTE')<>(role_name='service_role')
        THEN RAISE EXCEPTION 'Fenced writer ACL mismatch'; END IF;
      END LOOP;
    END LOOP;
    IF EXISTS(SELECT 1 FROM pg_proc WHERE oid IN(mint_fn::regprocedure,save_fn::regprocedure) AND prosecdef)
      OR EXISTS(SELECT 1 FROM pg_class WHERE oid IN('eventnexus_billing_private.quote_write_activation'::regclass,
        'eventnexus_billing_private.quote_write_pending'::regclass) AND NOT relrowsecurity)
    THEN RAISE EXCEPTION 'Writer wrapper or RLS boundary mismatch'; END IF;
    INSERT INTO auth.users(id,email) VALUES(a,'admin-'||a||'@example.test'),(b,'admin-'||b||'@example.test'),(member,'member-'||member||'@example.test');
    INSERT INTO public.profiles(id,role) VALUES(a,'admin'),(b,'admin'),(member,'user');
    INSERT INTO public.project_leads(id,created_at,full_name,email,idea_description,project_type) VALUES
      (l,cutoff-interval '1 day','Synthetic','fixture@example.test','Test only','company_website'),
      (l2,cutoff-interval '1 day','Synthetic 2','fixture2@example.test','Test only','company_website');
    INSERT INTO public.projects(id,lead_id,status) VALUES(p,l,'new'),(p2,l2,'new');
    INSERT INTO eventnexus_billing_private.quote_read_admission VALUES(p,l,g,'open'),(p2,l2,g2,'open');
    SET LOCAL ROLE anon;
    BEGIN PERFORM public.mint_project_quote_draft_intent(a,p,l,0); RAISE EXCEPTION 'Anonymous mint allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    RESET ROLE;
    SET LOCAL ROLE authenticated;
    BEGIN PERFORM public.save_fenced_project_quote_draft(a,p,l,gen_random_uuid(),0,1,'Fixture'); RAISE EXCEPTION 'Authenticated save allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    RESET ROLE;
    SET LOCAL ROLE service_role;
    BEGIN PERFORM public.record_project_quote_draft(p,l,gen_random_uuid(),a,0,1,'Fixture'); RAISE EXCEPTION 'Raw public writer allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM eventnexus_billing_private.record_quote_draft(p,l,gen_random_uuid(),a,0,1,'Fixture'); RAISE EXCEPTION 'Raw private writer allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN UPDATE eventnexus_billing_private.quote_write_activation SET enabled=true; RAISE EXCEPTION 'Service enabled gate';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM 1 FROM eventnexus_billing_private.quote_write_pending; RAISE EXCEPTION 'Service read pending control';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    IF public.mint_project_quote_draft_intent(a,p,l,0) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
      OR public.save_fenced_project_quote_draft(a,p,l,gen_random_uuid(),0,1,'Fixture') IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
      OR public.mint_project_quote_draft_intent(member,p,l,0) IS DISTINCT FROM '{"kind":"forbidden"}'::jsonb
    THEN RAISE EXCEPTION 'Default off or actor gate failed'; END IF;
    RESET ROLE;
    UPDATE eventnexus_billing_private.quote_read_activation SET enabled=true;
    SET LOCAL ROLE service_role;
    IF public.mint_project_quote_draft_intent(a,p,l,0) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
    THEN RAISE EXCEPTION 'Read flag alone authorized write'; END IF;
    RESET ROLE;
    UPDATE eventnexus_billing_private.quote_read_activation SET enabled=false;
    UPDATE eventnexus_billing_private.quote_write_activation SET enabled=true;
    SET LOCAL ROLE service_role;
    IF public.mint_project_quote_draft_intent(a,p,l,0) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
    THEN RAISE EXCEPTION 'Write flag alone authorized write'; END IF;
    RESET ROLE;
    UPDATE eventnexus_billing_private.quote_read_activation SET enabled=true;
    SET LOCAL ROLE service_role;
    IF public.mint_project_quote_draft_intent(a,p,l2,0)->>'kind' IS DISTINCT FROM 'stale'
      OR public.mint_project_quote_draft_intent(a,p,l,10000)->>'kind' IS DISTINCT FROM 'invalid'
      OR public.mint_project_quote_draft_intent(a,p,l,1)->>'kind' IS DISTINCT FROM 'stale'
      OR public.save_fenced_project_quote_draft(a,p,l,gen_random_uuid(),0,1,'Fixture')->>'kind' IS DISTINCT FROM 'stale'
    THEN RAISE EXCEPTION 'Unauthorized/nonminted intent allowed'; END IF;
    result:=public.mint_project_quote_draft_intent(a,p,l,0);
    IF result->>'kind' IS DISTINCT FROM 'minted' OR (SELECT count(*) FROM jsonb_object_keys(result))<>2
    THEN RAISE EXCEPTION 'Unexpected mint response'; END IF;
    old:=(result->>'token')::uuid;
    IF public.mint_project_quote_draft_intent(a,p,l,0) IS DISTINCT FROM result
      OR public.mint_project_quote_draft_intent(b,p,l,0) IS DISTINCT FROM '{"kind":"busy"}'::jsonb
      OR public.save_fenced_project_quote_draft(b,p,l,old,0,1,'Fixture')->>'kind' IS DISTINCT FROM 'stale'
      OR public.save_fenced_project_quote_draft(a,p2,l2,old,0,1,'Fixture')->>'kind' IS DISTINCT FROM 'stale'
    THEN RAISE EXCEPTION 'Mint replay or actor/project binding failed'; END IF;
    RESET ROLE;
    UPDATE eventnexus_billing_private.quote_write_pending SET expires_at=clock_timestamp()-interval '1 second' WHERE project_id=p;
    SET LOCAL ROLE service_role;
    IF public.save_fenced_project_quote_draft(a,p,l,old,0,1,'Fixture')->>'kind' IS DISTINCT FROM 'stale'
    THEN RAISE EXCEPTION 'Expired capability used'; END IF;
    result:=public.mint_project_quote_draft_intent(a,p,l,0);
    token:=(result->>'token')::uuid;
    IF result->>'kind' IS DISTINCT FROM 'minted' OR token=old
      OR public.save_fenced_project_quote_draft(a,p,l,old,0,1,'Fixture')->>'kind' IS DISTINCT FROM 'stale'
      OR public.save_fenced_project_quote_draft(a,p,l,token,0,0,'Fixture')->>'kind' IS DISTINCT FROM 'invalid'
      OR public.save_fenced_project_quote_draft(a,p,l,token,0,1,repeat('a',4001))->>'kind' IS DISTINCT FROM 'invalid'
    THEN RAISE EXCEPTION 'Expired replacement or payload validation failed'; END IF;
    result:=public.save_fenced_project_quote_draft(a,p,l,token,0,999999999999,'Synthetic v1');
    IF result IS DISTINCT FROM '{"kind":"saved","version":1}'::jsonb
      OR public.save_fenced_project_quote_draft(a,p,l,token,0,999999999999,'Synthetic v1') IS DISTINCT FROM result
      OR public.save_fenced_project_quote_draft(a,p,l,token,0,999999999998,'Synthetic v1')->>'kind' IS DISTINCT FROM 'conflict'
      OR public.mint_project_quote_draft_intent(a,p,l,1)->>'kind' IS DISTINCT FROM 'held'
      OR public.read_project_quote_drafts(a,p,l)->>'kind' IS DISTINCT FROM 'unavailable'
    THEN RAISE EXCEPTION 'Atomic save, replay, unknown classification or read gate failed'; END IF;
    RESET ROLE;
    IF EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_write_pending WHERE project_id=p)
      OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_attestation
        WHERE draft_id=token AND project_id=p AND lead_id=l AND generation=g AND actor_id=a
          AND expected_version=0 AND disposition='unknown' AND intent_expires_at IS NOT NULL)
    THEN RAISE EXCEPTION 'Pending capability not consumed or attestation self-certified'; END IF;
    -- Fixture owner simulates future separately approved classifier only.
    UPDATE eventnexus_billing_private.quote_read_attestation SET disposition='internal_unissued_unaccepted' WHERE draft_id=token;
    SET LOCAL ROLE service_role;
    IF public.read_project_quote_drafts(a,p,l)->>'kind' IS DISTINCT FROM 'ok'
    THEN RAISE EXCEPTION 'Reviewed fixture did not become readable'; END IF;
    result:=public.mint_project_quote_draft_intent(a,p,l,1); second:=(result->>'token')::uuid;
    IF result->>'kind' IS DISTINCT FROM 'minted' THEN RAISE EXCEPTION 'Second mint failed'; END IF;
    RESET ROLE;
    EXECUTE format('ALTER TABLE eventnexus_billing_private.quote_read_attestation ADD CONSTRAINT fixture_late_reject CHECK(draft_id<>%L::uuid) NOT VALID',second);
    SET LOCAL ROLE service_role;
    BEGIN
      PERFORM public.save_fenced_project_quote_draft(a,p,l,second,1,12345,'Synthetic v2');
      RAISE EXCEPTION 'Expected late attestation failure';
    EXCEPTION WHEN check_violation THEN NULL; END;
    RESET ROLE;
    IF EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts WHERE id=second)
      OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_write_pending q WHERE q.token=second)
    THEN RAISE EXCEPTION 'Late failure lost capability or leaked draft'; END IF;
    ALTER TABLE eventnexus_billing_private.quote_read_attestation DROP CONSTRAINT fixture_late_reject;
    SET LOCAL ROLE service_role;
    result:=public.save_fenced_project_quote_draft(a,p,l,second,1,12345,'Synthetic v2');
    IF result IS DISTINCT FROM '{"kind":"saved","version":2}'::jsonb
    THEN RAISE EXCEPTION 'Atomic second retry failed: %',result->>'kind'; END IF;
    result:=public.save_fenced_project_quote_draft(a,p,l,token,0,999999999999,'Synthetic v1');
    IF result IS DISTINCT FROM '{"kind":"saved","version":1}'::jsonb
    THEN RAISE EXCEPTION 'Older exact replay failed: %',result->>'kind'; END IF;
    -- Separate statement/RPC snapshot after the successful write.
    IF public.read_project_quote_drafts(a,p,l)->>'kind' IS DISTINCT FROM 'unavailable'
    THEN RAISE EXCEPTION 'New unknown attestation unexpectedly readable'; END IF;
    RESET ROLE;
    UPDATE eventnexus_billing_private.quote_read_attestation SET disposition='issued' WHERE draft_id=second;
    IF public.save_fenced_project_quote_draft(a,p,l,token,0,999999999999,'Synthetic v1')->>'kind' IS DISTINCT FROM 'held'
      OR public.mint_project_quote_draft_intent(a,p,l,2)->>'kind' IS DISTINCT FROM 'held'
    THEN RAISE EXCEPTION 'Issued classification overlooked'; END IF;
    UPDATE eventnexus_billing_private.quote_read_attestation SET disposition='internal_unissued_unaccepted',hold_reason='legal_claim',review_due_at=now()-interval '1 day' WHERE draft_id=second;
    IF public.mint_project_quote_draft_intent(a,p,l,2)->>'kind' IS DISTINCT FROM 'held'
    THEN RAISE EXCEPTION 'Overdue hold bypassed'; END IF;
    UPDATE eventnexus_billing_private.quote_read_attestation SET hold_reason=NULL,review_due_at=NULL WHERE draft_id=second;
    UPDATE eventnexus_billing_private.quote_read_admission SET generation=gen_random_uuid() WHERE project_id=p;
    IF public.save_fenced_project_quote_draft(a,p,l,token,0,999999999999,'Synthetic v1')->>'kind' IS DISTINCT FROM 'stale'
      OR public.mint_project_quote_draft_intent(a,p,l,2)->>'kind' IS DISTINCT FROM 'held'
    THEN RAISE EXCEPTION 'Stale generation or old history accepted'; END IF;
    UPDATE eventnexus_billing_private.quote_read_admission SET generation=g WHERE project_id=p;
    SET LOCAL ROLE service_role;
    result:=public.mint_project_quote_draft_intent(a,p2,l2,0); late:=(result->>'token')::uuid;
    IF result->>'kind' IS DISTINCT FROM 'minted' THEN RAISE EXCEPTION 'Pending-only fixture mint failed'; END IF;
    result:=public.cleanup_expired_project_leads(cutoff,100);
    IF result IS DISTINCT FROM '{"deleted":1,"remainingEligible":0,"quoteLinked":1}'::jsonb
      OR public.save_fenced_project_quote_draft(a,p2,l2,late,0,1,'Fixture')->>'kind' IS DISTINCT FROM 'stale'
    THEN RAISE EXCEPTION 'Cleanup pending-only or no-resurrection failed'; END IF;
    RESET ROLE;
    IF EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_write_pending WHERE project_id=p2)
      OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_admission WHERE project_id=p2)
      OR NOT EXISTS(SELECT 1 FROM public.project_leads WHERE id=l)
      OR (SELECT count(*) FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=p)<>2
    THEN RAISE EXCEPTION 'Pending-only cleanup or protected history changed'; END IF;
    IF EXISTS(SELECT 1 FROM public.project_messages WHERE project_id IN(p,p2))
    THEN RAISE EXCEPTION 'Unexpected communication side effect'; END IF;
    UPDATE eventnexus_billing_private.quote_read_attestation SET intent_expires_at=clock_timestamp()-interval '1 second' WHERE draft_id=token;
    IF public.save_fenced_project_quote_draft(a,p,l,token,0,999999999999,'Synthetic v1')->>'kind' IS DISTINCT FROM 'stale'
      OR (SELECT count(*) FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=p)<>2
    THEN RAISE EXCEPTION 'Expired consumed capability replay changed history'; END IF;
    -- Simulate a pre-revocation historical raw draft, no automatic backfill.
    INSERT INTO public.project_leads(id,full_name,email,idea_description,project_type)
      VALUES(old_lead,'Historical synthetic','old@example.test','Fixture','company_website');
    INSERT INTO public.projects(id,lead_id,status) VALUES(old_project,old_lead,'new');
    INSERT INTO eventnexus_billing_private.quote_read_admission VALUES(old_project,old_lead,old_gen,'open');
    INSERT INTO eventnexus_billing_private.project_quote_drafts(id,project_id,lead_id,version,currency,total_minor,scope,recorded_by)
      VALUES(old_draft,old_project,old_lead,1,'EUR',12345,'Historical synthetic',a);
    IF public.mint_project_quote_draft_intent(a,old_project,old_lead,1)->>'kind' IS DISTINCT FROM 'held'
      OR public.save_fenced_project_quote_draft(a,old_project,old_lead,old_draft,0,12345,'Historical synthetic')->>'kind' IS DISTINCT FROM 'stale'
    THEN RAISE EXCEPTION 'Legacy draft self-certified'; END IF;
    INSERT INTO eventnexus_billing_private.quote_read_attestation
      (draft_id,project_id,lead_id,generation,actor_id,expected_version,disposition)
      VALUES(old_draft,old_project,old_lead,old_gen,a,0,'internal_unissued_unaccepted');
    IF public.mint_project_quote_draft_intent(a,old_project,old_lead,1)->>'kind' IS DISTINCT FROM 'held'
    THEN RAISE EXCEPTION 'Historical read attestation inferred minted provenance'; END IF;
    RAISE SQLSTATE 'PZ026' USING MESSAGE='Synthetic writer rollback';
  EXCEPTION WHEN SQLSTATE 'PZ026' THEN
    RAISE NOTICE 'PAY-001 durable default-off generation writer, legacy ACL, exact replay, no self-certification, late rollback and retention guard verified';
  END;
  IF EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_write_pending)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_attestation)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_admission)
    OR EXISTS(SELECT 1 FROM public.project_leads)
    OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_write_activation WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_activation WHERE singleton AND NOT enabled)
  THEN RAISE EXCEPTION 'Writer fixture escaped rollback'; END IF;
END $$;
