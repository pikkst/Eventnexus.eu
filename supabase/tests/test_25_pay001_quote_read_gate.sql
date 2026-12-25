-- Disposable empty local/CI database only. Every row and flag change rolls back.
DO $$
DECLARE
  a uuid:=gen_random_uuid(); m uuid:=gen_random_uuid();
  p uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); g uuid:=gen_random_uuid();
  p2 uuid:=gen_random_uuid(); l2 uuid:=gen_random_uuid(); g2 uuid:=gen_random_uuid();
  d uuid; oldest uuid; newest uuid; result jsonb; role_name text; tbl text; classification text;
  func text:='public.read_project_quote_drafts(uuid,uuid,uuid)';
  priv text:='eventnexus_billing_private.read_project_quote_drafts(uuid,uuid,uuid)';
  cutoff timestamptz:='2001-01-01T00:00:00Z';
BEGIN
  IF current_setting('eventnexus.disposable_quote_purge_proof',true) IS DISTINCT FROM '1'
    OR EXISTS(SELECT 1 FROM public.project_leads)
    OR EXISTS(SELECT 1 FROM public.projects)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_admission)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_attestation)
    OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_activation WHERE singleton AND NOT enabled)
  THEN RAISE EXCEPTION 'Requires empty disposable database with disabled quote read gate'; END IF;
  BEGIN
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_function_privilege(role_name,func,'EXECUTE') OR has_function_privilege(role_name,priv,'EXECUTE')
      THEN RAISE EXCEPTION 'Unexpected public read grant'; END IF;
    END LOOP;
    IF NOT has_function_privilege('service_role',func,'EXECUTE') OR
      NOT has_function_privilege('service_role',priv,'EXECUTE') OR
      (SELECT prosecdef FROM pg_proc WHERE oid=func::regprocedure)
    THEN RAISE EXCEPTION 'Invalid read RPC boundary'; END IF;
    FOREACH tbl IN ARRAY ARRAY['quote_read_activation','quote_read_admission','quote_read_attestation'] LOOP
      IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=('eventnexus_billing_private.'||tbl)::regclass)
      THEN RAISE EXCEPTION 'Missing private RLS'; END IF;
      FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
        IF has_table_privilege(role_name,'eventnexus_billing_private.'||tbl,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
        THEN RAISE EXCEPTION 'Unexpected direct control access'; END IF;
      END LOOP;
    END LOOP;
    INSERT INTO auth.users(id,email) VALUES(a,'admin-'||a||'@example.test'),(m,'member-'||m||'@example.test');
    INSERT INTO public.profiles(id,role) VALUES(a,'admin'),(m,'user');
    INSERT INTO public.project_leads(id,created_at,full_name,email,idea_description,project_type) VALUES
      (l,cutoff-interval '1 day','Synthetic','fixture@example.test','Test only','company_website'),
      (l2,cutoff-interval '1 day','Empty','empty@example.test','Test only','company_website');
    INSERT INTO public.projects(id,lead_id,status) VALUES(p,l,'new'),(p2,l2,'new');
    INSERT INTO eventnexus_billing_private.quote_read_admission VALUES(p,l,g,'open'),(p2,l2,g2,'open');
    FOR i IN 1..12 LOOP
      d:=gen_random_uuid();
      INSERT INTO eventnexus_billing_private.project_quote_drafts
        (id,project_id,lead_id,version,currency,total_minor,scope,recorded_by)
      VALUES(d,p,l,i,'EUR',999999999999,CASE WHEN i=12 THEN '<script>synthetic</script>' ELSE 'older scope' END,a);
      INSERT INTO eventnexus_billing_private.quote_read_attestation
        (draft_id,project_id,lead_id,generation,actor_id,expected_version,disposition)
      VALUES(d,p,l,g,a,i-1,'internal_unissued_unaccepted');
      IF i=1 THEN oldest:=d; END IF;
      IF i=12 THEN newest:=d; END IF;
    END LOOP;
    SET LOCAL ROLE anon;
    BEGIN
      PERFORM public.read_project_quote_drafts(a,p,l); RAISE EXCEPTION 'Anon RPC allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    RESET ROLE;
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.read_project_quote_drafts(a,p,l); RAISE EXCEPTION 'Authenticated RPC allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    RESET ROLE;
    SET LOCAL ROLE service_role;
    IF public.read_project_quote_drafts(a,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
      OR public.read_project_quote_drafts(m,p,l) IS DISTINCT FROM '{"kind":"forbidden"}'::jsonb
    THEN RAISE EXCEPTION 'Default-off or role gate failed'; END IF;
    BEGIN
      UPDATE eventnexus_billing_private.quote_read_activation SET enabled=true; RAISE EXCEPTION 'Service enabled gate';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    RESET ROLE;
    -- Fixture owner simulates future approved gate/authorizer. Never live.
    UPDATE eventnexus_billing_private.quote_read_activation SET enabled=true;
    SET LOCAL ROLE service_role;
    result:=public.read_project_quote_drafts(a,p,l);
    IF result->>'kind' IS DISTINCT FROM 'ok' OR jsonb_array_length(result->'history')<>10
      OR result->>'hasMore' IS DISTINCT FROM 'true' OR result->>'latestScope' IS DISTINCT FROM '<script>synthetic</script>'
      OR result->'history'->0->>'totalMinor' IS DISTINCT FROM '999999999999'
      OR result->'history'->0->>'version' IS DISTINCT FROM '12'
      OR result->'history'->9->>'version' IS DISTINCT FROM '3'
      OR result::text LIKE '%older scope%' OR result::text LIKE '%'||a::text||'%'
      OR result::text LIKE '%'||g::text||'%'
      OR public.read_project_quote_drafts(a,p,l2) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
      OR public.read_project_quote_drafts(a,p2,l2) IS DISTINCT FROM '{"kind":"ok","history":[],"hasMore":false,"latestScope":null}'::jsonb
    THEN RAISE EXCEPTION 'Projection/binding/empty/metadata boundary failed'; END IF;
    -- Legacy writer remains compatible but cannot certify its new draft.
    d:=gen_random_uuid();
    result:=public.record_project_quote_draft(p,l,d,a,12,100,'uncertified draft');
    IF result->>'kind' IS DISTINCT FROM 'saved' OR
      public.read_project_quote_drafts(a,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
    THEN RAISE EXCEPTION 'Legacy writer inferred classification'; END IF;
    RESET ROLE;
    DELETE FROM eventnexus_billing_private.project_quote_drafts WHERE id=d;
    UPDATE eventnexus_billing_private.quote_read_attestation SET hold_reason='legal_claim',review_due_at=now()-interval '1 day' WHERE draft_id=oldest;
    IF public.read_project_quote_drafts(a,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
    THEN RAISE EXCEPTION 'Old held draft overlooked'; END IF;
    UPDATE eventnexus_billing_private.quote_read_attestation SET hold_reason=NULL,review_due_at=NULL WHERE draft_id=oldest;
    FOREACH classification IN ARRAY ARRAY['unknown','externally_disclosed','accepted','issued'] LOOP
      UPDATE eventnexus_billing_private.quote_read_attestation SET disposition=classification WHERE draft_id=oldest;
      IF public.read_project_quote_drafts(a,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
      THEN RAISE EXCEPTION 'Non-internal historical classification overlooked'; END IF;
    END LOOP;
    DELETE FROM eventnexus_billing_private.quote_read_attestation WHERE draft_id=oldest;
    IF public.read_project_quote_drafts(a,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
    THEN RAISE EXCEPTION 'Missing historical attestation overlooked'; END IF;
    INSERT INTO eventnexus_billing_private.quote_read_attestation
      (draft_id,project_id,lead_id,generation,actor_id,expected_version,disposition)
    VALUES(oldest,p,l,g,m,0,'internal_unissued_unaccepted');
    IF public.read_project_quote_drafts(a,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
    THEN RAISE EXCEPTION 'Mismatched attestation actor accepted'; END IF;
    UPDATE eventnexus_billing_private.quote_read_attestation SET actor_id=a,expected_version=1 WHERE draft_id=oldest;
    IF public.read_project_quote_drafts(a,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
    THEN RAISE EXCEPTION 'Mismatched attestation version accepted'; END IF;
    UPDATE eventnexus_billing_private.quote_read_attestation SET expected_version=0 WHERE draft_id=oldest;
    UPDATE public.projects SET lead_id=NULL WHERE id=p;
    IF public.read_project_quote_drafts(a,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
    THEN RAISE EXCEPTION 'Detached project read accepted'; END IF;
    UPDATE public.projects SET lead_id=l WHERE id=p;
    UPDATE eventnexus_billing_private.quote_read_admission SET generation=gen_random_uuid() WHERE project_id=p;
    IF public.read_project_quote_drafts(a,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
    THEN RAISE EXCEPTION 'Stale generation accepted'; END IF;
    UPDATE eventnexus_billing_private.quote_read_admission SET generation=g,state='restricted' WHERE project_id=p;
    IF public.read_project_quote_drafts(a,p,l) IS DISTINCT FROM '{"kind":"unavailable"}'::jsonb
    THEN RAISE EXCEPTION 'Restricted read allowed'; END IF;
    UPDATE eventnexus_billing_private.quote_read_admission SET state='open' WHERE project_id=p;
    UPDATE public.profiles SET role='user' WHERE id=a;
    IF public.read_project_quote_drafts(a,p,l) IS DISTINCT FROM '{"kind":"forbidden"}'::jsonb
    THEN RAISE EXCEPTION 'Revoked admin accepted'; END IF;
    UPDATE public.profiles SET role='admin' WHERE id=a;
    -- Admission-only inquiry expiry must still work without orphan control rows;
    -- protected quote-linked inquiry and 12 draft rows must survive.
    SET LOCAL ROLE service_role;
    result:=public.cleanup_expired_project_leads(cutoff,100);
    RESET ROLE;
    IF result IS DISTINCT FROM '{"deleted":1,"remainingEligible":0,"quoteLinked":1}'::jsonb
      OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_admission WHERE project_id=p2)
      OR EXISTS(SELECT 1 FROM public.project_leads WHERE id=l2)
      OR NOT EXISTS(SELECT 1 FROM public.projects WHERE id=p2 AND lead_id IS NULL)
      OR (SELECT count(*) FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=p)<>12
      OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_attestation WHERE draft_id=newest)
    THEN RAISE EXCEPTION 'Admission altered cleanup/quote history retention'; END IF;
    RAISE SQLSTATE 'PZ025' USING MESSAGE='Synthetic read gate rollback';
  EXCEPTION WHEN SQLSTATE 'PZ025' THEN
    RAISE NOTICE 'PAY-001 durable read gate, bounded projection, permissions, legacy uncertified deny, revocation and cleanup verified';
  END;
  IF EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_admission)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_attestation)
    OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_activation WHERE singleton AND NOT enabled)
    OR EXISTS(SELECT 1 FROM public.project_leads WHERE id IN (l,l2))
  THEN RAISE EXCEPTION 'Fixture escaped rollback'; END IF;
END $$;
