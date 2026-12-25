-- Rollback-only: exact fresh runner-owned local database.
DO $$
DECLARE
  owner_actor uuid:=gen_random_uuid(); ordinary uuid:=gen_random_uuid();
  p uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); g uuid:=gen_random_uuid();
  token uuid; result jsonb; binding text; previous_epoch uuid; role_name text; tbl text; fn text;
BEGIN
  IF current_setting('eventnexus.disposable_quote_purge_proof',true) IS DISTINCT FROM '1'
    OR EXISTS(SELECT 1 FROM public.projects) OR EXISTS(SELECT 1 FROM public.project_leads)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_owner_confirmations)
    OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_owner_authority WHERE singleton AND NOT enabled AND actor_id IS NULL)
    OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_activation WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_write_activation WHERE singleton AND NOT enabled)
  THEN RAISE EXCEPTION 'Requires empty opted-in disposable database'; END IF;
  BEGIN
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
      FOREACH tbl IN ARRAY ARRAY['quote_owner_authority','quote_owner_confirmations'] LOOP
        IF has_table_privilege(role_name,'eventnexus_billing_private.'||tbl,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
          THEN RAISE EXCEPTION 'Owner control table exposed'; END IF;
      END LOOP;
      FOREACH fn IN ARRAY ARRAY['public.read_owner_quote_confirmation(uuid,uuid,uuid)',
        'public.confirm_owner_quote_draft(uuid,uuid,uuid,integer,text)',
        'eventnexus_billing_private.read_owner_quote_confirmation(uuid,uuid,uuid)',
        'eventnexus_billing_private.confirm_owner_quote_draft(uuid,uuid,uuid,integer,text)'] LOOP
        IF has_function_privilege(role_name,fn,'EXECUTE')<>(role_name='service_role')
          THEN RAISE EXCEPTION 'Owner acknowledgement RPC ACL mismatch'; END IF;
      END LOOP;
      IF has_function_privilege(role_name,'eventnexus_billing_private.owner_quote_confirmation_snapshot(uuid,uuid,uuid)','EXECUTE')
        THEN RAISE EXCEPTION 'Private snapshot helper exposed'; END IF;
    END LOOP;
    INSERT INTO auth.users(id,email) VALUES(owner_actor,'owner-'||owner_actor||'@example.test'),(ordinary,'ordinary-'||ordinary||'@example.test');
    INSERT INTO public.profiles(id,role) VALUES(owner_actor,'admin'),(ordinary,'admin');
    INSERT INTO public.project_leads(id,full_name,email,idea_description,project_type) VALUES(l,'Synthetic','fixture@example.test','Test only','company_website');
    INSERT INTO public.projects(id,lead_id,status) VALUES(p,l,'new');
    INSERT INTO eventnexus_billing_private.quote_read_admission VALUES(p,l,g,'open');
    SET LOCAL ROLE service_role;
    IF public.read_owner_quote_confirmation(owner_actor,p,l) IS DISTINCT FROM '{"kind":"forbidden"}'::jsonb
      THEN RAISE EXCEPTION 'Default unassigned gate exposed owner projection'; END IF;
    BEGIN UPDATE eventnexus_billing_private.quote_owner_authority SET enabled=true,actor_id=owner_actor; RAISE EXCEPTION 'Service provisioned owner';
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    RESET ROLE;
    UPDATE eventnexus_billing_private.quote_read_activation SET enabled=true;
    UPDATE eventnexus_billing_private.quote_write_activation SET enabled=true;
    UPDATE eventnexus_billing_private.quote_owner_authority SET enabled=true,actor_id=owner_actor;
    SET LOCAL ROLE service_role;
    IF public.read_owner_quote_confirmation(ordinary,p,l) IS DISTINCT FROM '{"kind":"forbidden"}'::jsonb
      OR public.read_owner_quote_confirmation(owner_actor,p,l) IS DISTINCT FROM '{"kind":"empty"}'::jsonb
      THEN RAISE EXCEPTION 'Owner role/empty admission mismatch'; END IF;
    result:=public.mint_project_quote_draft_intent(owner_actor,p,l,0); token:=(result->>'token')::uuid;
    IF public.save_fenced_project_quote_draft(owner_actor,p,l,token,0,999999999999,'Synthetic <scope>') IS DISTINCT FROM '{"kind":"saved","version":1}'::jsonb
      THEN RAISE EXCEPTION 'Synthetic owner-authored draft not saved'; END IF;
    result:=public.read_owner_quote_confirmation(owner_actor,p,l);
    IF result->>'kind' IS DISTINCT FROM 'pending' OR result->>'version' IS DISTINCT FROM '1'
      OR result->>'totalMinor' IS DISTINCT FROM '999999999999' OR result->>'scope' IS DISTINCT FROM 'Synthetic <scope>'
      OR result::text LIKE '%'||token::text||'%' OR result::text LIKE '%'||g::text||'%'
      THEN RAISE EXCEPTION 'Owner projection leaked identity or wrong exact content'; END IF;
    binding:=result->>'reviewBinding';
    IF public.confirm_owner_quote_draft(ordinary,p,l,1,binding) IS DISTINCT FROM '{"kind":"forbidden"}'::jsonb
      OR public.confirm_owner_quote_draft(owner_actor,p,l,2,binding) IS DISTINCT FROM '{"kind":"stale"}'::jsonb
      OR public.confirm_owner_quote_draft(owner_actor,p,l,1,repeat('0',64)) IS DISTINCT FROM '{"kind":"stale"}'::jsonb
      THEN RAISE EXCEPTION 'Ordinary admin or stale snapshot confirmed'; END IF;
    RESET ROLE;
    -- Injected final write failure must not create acknowledgement or modify classification.
    ALTER TABLE eventnexus_billing_private.quote_owner_confirmations ADD CONSTRAINT fixture_fail CHECK(false);
    SET LOCAL ROLE service_role;
    BEGIN PERFORM public.confirm_owner_quote_draft(owner_actor,p,l,1,binding); RAISE EXCEPTION 'Injected failure absent';
      EXCEPTION WHEN check_violation THEN NULL; END;
    RESET ROLE;
    ALTER TABLE eventnexus_billing_private.quote_owner_confirmations DROP CONSTRAINT fixture_fail;
    IF EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_owner_confirmations) THEN RAISE EXCEPTION 'Failed audit persisted'; END IF;
    SET LOCAL ROLE service_role;
    IF public.confirm_owner_quote_draft(owner_actor,p,l,1,binding) IS DISTINCT FROM '{"kind":"confirmed","version":1}'::jsonb
      OR public.confirm_owner_quote_draft(owner_actor,p,l,1,binding) IS DISTINCT FROM '{"kind":"confirmed","version":1}'::jsonb
      THEN RAISE EXCEPTION 'Exact owner confirmation or replay failed'; END IF;
    RESET ROLE;
    IF (SELECT count(*) FROM eventnexus_billing_private.quote_owner_confirmations WHERE draft_id=token AND actor_id=owner_actor AND admission_generation=g AND version=1)<>1
      OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_attestation WHERE draft_id=token AND disposition='unknown' AND hold_reason IS NULL)
      THEN RAISE EXCEPTION 'Confirmation mutated classification or duplicate audit'; END IF;
    SET LOCAL ROLE service_role;
    IF public.read_owner_quote_confirmation(owner_actor,p,l)->>'kind' IS DISTINCT FROM 'confirmed'
      OR public.read_project_quote_drafts(owner_actor,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
      OR public.mint_project_quote_draft_intent(owner_actor,p,l,1) IS DISTINCT FROM '{"kind":"held"}'::jsonb
      THEN RAISE EXCEPTION 'Commercial acknowledgement unlocked retention or next version'; END IF;
    RESET ROLE;
    UPDATE eventnexus_billing_private.quote_read_attestation SET hold_reason='pending_review',review_due_at=now()-interval '1 day' WHERE draft_id=token;
    SET LOCAL ROLE service_role;
    IF public.read_owner_quote_confirmation(owner_actor,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
      OR public.confirm_owner_quote_draft(owner_actor,p,l,1,binding) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
      THEN RAISE EXCEPTION 'Owner bypassed documented hold'; END IF;
    RESET ROLE;
    UPDATE eventnexus_billing_private.quote_read_attestation SET hold_reason=NULL,review_due_at=NULL,disposition='externally_disclosed' WHERE draft_id=token;
    SET LOCAL ROLE service_role;
    IF public.read_owner_quote_confirmation(owner_actor,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
      THEN RAISE EXCEPTION 'Owner projected external classification'; END IF;
    RESET ROLE;
    UPDATE eventnexus_billing_private.quote_read_attestation SET disposition='unknown',intent_expires_at=NULL WHERE draft_id=token;
    SET LOCAL ROLE service_role;
    IF public.read_owner_quote_confirmation(owner_actor,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
      THEN RAISE EXCEPTION 'Owner projected missing minted provenance'; END IF;
    RESET ROLE;
    UPDATE eventnexus_billing_private.quote_read_attestation SET intent_expires_at=now()+interval '1 minute' WHERE draft_id=token;
    SELECT generation INTO previous_epoch FROM eventnexus_billing_private.quote_owner_authority WHERE singleton;
    UPDATE eventnexus_billing_private.quote_owner_authority SET enabled=false;
    UPDATE eventnexus_billing_private.quote_owner_authority SET enabled=true;
    IF EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_owner_authority WHERE generation=previous_epoch) THEN RAISE EXCEPTION 'Authority epoch not rotated'; END IF;
    SET LOCAL ROLE service_role;
    IF public.confirm_owner_quote_draft(owner_actor,p,l,1,binding) IS DISTINCT FROM '{"kind":"stale"}'::jsonb
      THEN RAISE EXCEPTION 'Old owner epoch accepted'; END IF;
    RESET ROLE;
    UPDATE public.profiles SET role='user' WHERE id=owner_actor;
    SET LOCAL ROLE service_role;
    IF public.read_owner_quote_confirmation(owner_actor,p,l) IS DISTINCT FROM '{"kind":"forbidden"}'::jsonb
      THEN RAISE EXCEPTION 'Revoked owner read'; END IF;
    RESET ROLE;
    RAISE EXCEPTION 'rollback owner fixture' USING ERRCODE='P9099';
  EXCEPTION WHEN SQLSTATE 'P9099' THEN NULL;
  END;
  RAISE NOTICE 'PAY-001 owner-only acknowledgement ACL, exact replay, no legal classification, hold, revocation and rollback verified';
END $$;
