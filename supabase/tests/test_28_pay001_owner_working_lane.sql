-- Rollback-only fixture inside guarded empty native test DB.
DO $$
DECLARE
  owner_actor uuid:=gen_random_uuid(); ordinary uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); l uuid:=gen_random_uuid();
  old_p uuid:=gen_random_uuid(); old_l uuid:=gen_random_uuid(); old_g uuid:=gen_random_uuid(); t1 uuid; t2 uuid; legacy_token uuid;
  b text; review1 text; review2 text; result jsonb; role_name text; tbl text; fn text;
BEGIN
  IF current_setting('eventnexus.disposable_quote_purge_proof',true) IS DISTINCT FROM '1'
    OR EXISTS(SELECT 1 FROM public.projects) OR EXISTS(SELECT 1 FROM public.project_leads)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_working_admissions)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_working_origins)
    OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_working_activation WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_owner_authority WHERE singleton AND NOT enabled AND actor_id IS NULL)
    THEN RAISE EXCEPTION 'Requires empty opted-in disposable database'; END IF;
  BEGIN
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
      FOREACH tbl IN ARRAY ARRAY['quote_working_activation','quote_working_admissions','quote_working_origins'] LOOP
        IF has_table_privilege(role_name,'eventnexus_billing_private.'||tbl,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN RAISE EXCEPTION 'Working controls exposed'; END IF;
      END LOOP;
      FOREACH fn IN ARRAY ARRAY['public.read_working_quote(uuid,uuid,uuid)','public.admit_working_quote(uuid,uuid,uuid,text)',
        'public.mint_working_quote_intent(uuid,uuid,uuid,integer)','public.save_working_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)',
        'public.confirm_working_quote_draft(uuid,uuid,uuid,integer,text)'] LOOP
        IF has_function_privilege(role_name,fn,'EXECUTE')<>(role_name='service_role') THEN RAISE EXCEPTION 'Working RPC ACL'; END IF;
      END LOOP;
      IF has_function_privilege(role_name,'eventnexus_billing_private.lock_quote_binding_internal(uuid,uuid,uuid,boolean)','EXECUTE') THEN RAISE EXCEPTION 'Lane-lock helper exposed'; END IF;
    END LOOP;
    INSERT INTO auth.users(id,email) VALUES(owner_actor,'owner-'||owner_actor||'@example.test'),(ordinary,'ordinary-'||ordinary||'@example.test');
    INSERT INTO public.profiles(id,role) VALUES(owner_actor,'admin'),(ordinary,'admin');
    INSERT INTO public.project_leads(id,created_at,full_name,email,idea_description,project_type) VALUES
      (l,'2000-01-01','Synthetic','fixture@example.test','Test only','company_website'),(old_l,now(),'Synthetic old','fixture2@example.test','Test only','company_website');
    INSERT INTO public.projects(id,lead_id,status) VALUES(p,l,'new'),(old_p,old_l,'new');
    INSERT INTO eventnexus_billing_private.quote_read_admission(project_id,lead_id,generation,state) VALUES(old_p,old_l,old_g,'open');
    UPDATE eventnexus_billing_private.quote_owner_authority SET enabled=true,actor_id=owner_actor;
    UPDATE eventnexus_billing_private.quote_read_activation SET enabled=true;
    UPDATE eventnexus_billing_private.quote_write_activation SET enabled=true;
    SET LOCAL ROLE service_role;
    IF public.read_working_quote(owner_actor,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb THEN RAISE EXCEPTION 'Working DB gate bypass'; END IF;
    RESET ROLE;
    UPDATE eventnexus_billing_private.quote_working_activation SET enabled=true;
    SET LOCAL ROLE service_role;
    IF public.read_working_quote(ordinary,p,l) IS DISTINCT FROM '{"kind":"forbidden"}'::jsonb
      OR public.read_working_quote(owner_actor,old_p,old_l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
      OR public.read_working_quote(owner_actor,p,old_l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
      THEN RAISE EXCEPTION 'Ordinary owner/history/binding denial'; END IF;
    -- Prior non-working lane remains compatible; it still cannot be enrolled or
    -- use the new application-origin path, and never gets a marker.
    result:=public.mint_project_quote_draft_intent(ordinary,old_p,old_l,0);
    legacy_token:=(result->>'token')::uuid;
    IF legacy_token IS NULL OR public.save_fenced_project_quote_draft(ordinary,old_p,old_l,legacy_token,0,100,'Old lane synthetic') IS DISTINCT FROM '{"kind":"saved","version":1}'::jsonb
      OR public.read_working_quote(owner_actor,old_p,old_l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
      THEN RAISE EXCEPTION 'Non-working lane compatibility or enrollment regression'; END IF;
    result:=public.read_working_quote(owner_actor,p,l); b:=result->>'admissionBinding';
    IF result->>'kind' IS DISTINCT FROM 'eligible' OR b IS NULL
      OR public.admit_working_quote(ordinary,p,l,b) IS DISTINCT FROM '{"kind":"forbidden"}'::jsonb
      OR public.admit_working_quote(owner_actor,p,l,repeat('0',64)) IS DISTINCT FROM '{"kind":"stale"}'::jsonb
      THEN RAISE EXCEPTION 'Admission binding or actor gate'; END IF;
    RESET ROLE;
    ALTER TABLE eventnexus_billing_private.quote_working_admissions ADD CONSTRAINT fixture_fail CHECK(false);
    SET LOCAL ROLE service_role;
    BEGIN PERFORM public.admit_working_quote(owner_actor,p,l,b); RAISE EXCEPTION 'Injected failure absent'; EXCEPTION WHEN check_violation THEN NULL; END;
    RESET ROLE;
    ALTER TABLE eventnexus_billing_private.quote_working_admissions DROP CONSTRAINT fixture_fail;
    IF EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_admission WHERE project_id=p) THEN RAISE EXCEPTION 'Partial admission'; END IF;
    SET LOCAL ROLE service_role;
    IF public.admit_working_quote(owner_actor,p,l,b) IS DISTINCT FROM '{"kind":"admitted"}'::jsonb
      OR public.admit_working_quote(owner_actor,p,l,b) IS DISTINCT FROM '{"kind":"admitted"}'::jsonb
      THEN RAISE EXCEPTION 'Admission/replay failed'; END IF;
    IF public.mint_project_quote_draft_intent(owner_actor,p,l,0) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
      OR public.read_project_quote_drafts(ordinary,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
      OR public.mint_working_quote_intent(ordinary,p,l,0) IS DISTINCT FROM '{"kind":"forbidden"}'::jsonb
      THEN RAISE EXCEPTION 'Legacy or ordinary writer bypass'; END IF;
    result:=public.mint_working_quote_intent(owner_actor,p,l,0); t1:=(result->>'token')::uuid;
    IF t1 IS NULL OR public.mint_working_quote_intent(owner_actor,p,l,0) IS DISTINCT FROM result THEN RAISE EXCEPTION 'Mint replay'; END IF;
    RESET ROLE;
    ALTER TABLE eventnexus_billing_private.quote_working_origins ADD CONSTRAINT fixture_fail CHECK(false);
    SET LOCAL ROLE service_role;
    BEGIN PERFORM public.save_working_quote_draft(owner_actor,p,l,t1,0,125007,'First synthetic'); RAISE EXCEPTION 'Origin failure absent'; EXCEPTION WHEN check_violation THEN NULL; END;
    RESET ROLE;
    ALTER TABLE eventnexus_billing_private.quote_working_origins DROP CONSTRAINT fixture_fail;
    IF EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts WHERE id=t1)
      OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_write_pending WHERE token=t1)
      THEN RAISE EXCEPTION 'Partial draft on origin failure'; END IF;
    SET LOCAL ROLE service_role;
    IF public.save_working_quote_draft(owner_actor,p,l,t1,0,125007,'First synthetic') IS DISTINCT FROM '{"kind":"saved","version":1}'::jsonb
      OR public.save_working_quote_draft(owner_actor,p,l,t1,0,125007,'First synthetic') IS DISTINCT FROM '{"kind":"saved","version":1}'::jsonb
      OR public.save_working_quote_draft(owner_actor,p,l,t1,0,125008,'First synthetic') IS DISTINCT FROM '{"kind":"conflict"}'::jsonb
      THEN RAISE EXCEPTION 'Exact save/replay/conflict'; END IF;
    result:=public.read_working_quote(owner_actor,p,l); review1:=result->>'reviewBinding';
    IF result->>'kind' IS DISTINCT FROM 'pending' OR result->>'totalMinor' IS DISTINCT FROM '125007' OR result::text LIKE '%'||t1::text||'%'
      OR public.mint_working_quote_intent(owner_actor,p,l,1) IS DISTINCT FROM '{"kind":"held"}'::jsonb
      OR public.read_owner_quote_confirmation(owner_actor,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
      THEN RAISE EXCEPTION 'Pending working snapshot or old owner projection'; END IF;
    IF public.confirm_working_quote_draft(owner_actor,p,l,1,review1) IS DISTINCT FROM '{"kind":"confirmed","version":1}'::jsonb
      OR public.confirm_working_quote_draft(owner_actor,p,l,1,review1) IS DISTINCT FROM '{"kind":"confirmed","version":1}'::jsonb
      THEN RAISE EXCEPTION 'Commercial confirmation/replay'; END IF;
    result:=public.mint_working_quote_intent(owner_actor,p,l,1); t2:=(result->>'token')::uuid;
    IF t2 IS NULL OR public.save_working_quote_draft(owner_actor,p,l,t2,1,200001,'Second synthetic') IS DISTINCT FROM '{"kind":"saved","version":2}'::jsonb
      THEN RAISE EXCEPTION 'Owner revision blocked'; END IF;
    result:=public.read_working_quote(owner_actor,p,l);review2:=result->>'reviewBinding';
    IF result->>'kind' IS DISTINCT FROM 'pending' OR result->>'version' IS DISTINCT FROM '2'
      OR public.confirm_working_quote_draft(owner_actor,p,l,1,review1) IS DISTINCT FROM '{"kind":"stale"}'::jsonb
      OR public.mint_working_quote_intent(owner_actor,p,l,2) IS DISTINCT FROM '{"kind":"held"}'::jsonb
      OR public.confirm_working_quote_draft(ordinary,p,l,2,review2) IS DISTINCT FROM '{"kind":"forbidden"}'::jsonb
      THEN RAISE EXCEPTION 'New revision did not require own acknowledgement'; END IF;
    IF public.confirm_working_quote_draft(owner_actor,p,l,2,review2) IS DISTINCT FROM '{"kind":"confirmed","version":2}'::jsonb
      THEN RAISE EXCEPTION 'Second owner acknowledgement failed'; END IF;
    RESET ROLE;
    IF (SELECT count(*) FROM eventnexus_billing_private.quote_working_origins WHERE project_id=p)<>2
      OR (SELECT count(*) FROM eventnexus_billing_private.quote_owner_confirmations WHERE draft_id IN(t1,t2))<>2
      OR (SELECT count(*) FROM eventnexus_billing_private.quote_read_attestation WHERE project_id=p AND disposition='unknown')<>2
      THEN RAISE EXCEPTION 'Origins/audit/legal unknown mismatch'; END IF;
    SET LOCAL ROLE service_role;
    result:=public.cleanup_expired_project_leads('2001-01-01',100);
    IF result->>'deleted' IS DISTINCT FROM '0' OR result->>'quoteLinked' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'Working unknown cleanup hold bypass'; END IF;
    RESET ROLE;
    UPDATE public.projects SET status='blocked' WHERE id=p;
    SET LOCAL ROLE service_role;
    IF public.read_working_quote(owner_actor,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
      OR public.mint_working_quote_intent(owner_actor,p,l,2) IS DISTINCT FROM '{"kind":"held"}'::jsonb THEN RAISE EXCEPTION 'Blocked project working lane bypass'; END IF;
    RESET ROLE;
    UPDATE public.projects SET status='reviewed' WHERE id=p;
    UPDATE eventnexus_billing_private.quote_read_attestation SET hold_reason='pending_review',review_due_at=now()-interval '1 day' WHERE draft_id=t1;
    SET LOCAL ROLE service_role;
    IF public.read_working_quote(owner_actor,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb THEN RAISE EXCEPTION 'Old overdue hold bypass'; END IF;
    RESET ROLE;
    UPDATE eventnexus_billing_private.quote_read_attestation SET hold_reason=NULL,review_due_at=NULL,disposition='externally_disclosed' WHERE draft_id=t1;
    SET LOCAL ROLE service_role;
    IF public.read_working_quote(owner_actor,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb THEN RAISE EXCEPTION 'External fact bypass'; END IF;
    RESET ROLE;
    UPDATE eventnexus_billing_private.quote_read_attestation SET disposition='unknown' WHERE draft_id=t1;
    DELETE FROM eventnexus_billing_private.quote_working_origins WHERE draft_id=t1;
    SET LOCAL ROLE service_role;
    IF public.read_working_quote(owner_actor,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb THEN RAISE EXCEPTION 'Missing origin bypass'; END IF;
    RESET ROLE;
    DELETE FROM eventnexus_billing_private.quote_working_admissions WHERE project_id=p;
    SET LOCAL ROLE service_role;
    IF public.mint_project_quote_draft_intent(owner_actor,p,l,2) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb THEN RAISE EXCEPTION 'Missing working marker fell into legacy'; END IF;
    RESET ROLE;
    RAISE EXCEPTION 'rollback fixture' USING ERRCODE='P9098';
  EXCEPTION WHEN SQLSTATE 'P9098' THEN NULL;
  END;
  RAISE NOTICE 'PAY-001 working admission, two revisions, exact owner confirmations, atomic origin and unchanged unknown retention verified';
END $$;
