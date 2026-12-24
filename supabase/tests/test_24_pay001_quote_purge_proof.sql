-- PAY-001: DISPOSABLE DATABASE PROOF ONLY. Never a migration or live endpoint.
-- This single DO statement creates even the proof schema inside a rollback-only
-- subtransaction. No existing records, API schema, production grants or schedule.
-- Requires explicit session-only eventnexus.disposable_quote_purge_proof=1.
DO $proof$
DECLARE
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); u uuid := gen_random_uuid();
  p uuid := gen_random_uuid(); l uuid := gen_random_uuid(); g uuid := gen_random_uuid();
  p2 uuid := gen_random_uuid(); l2 uuid := gen_random_uuid(); g2 uuid := gen_random_uuid();
  p3 uuid := gen_random_uuid(); l3 uuid := gen_random_uuid(); g3 uuid := gen_random_uuid();
  scope1 uuid; scope2 uuid; scope3 uuid; other_draft uuid; expired_token uuid; stale_token uuid;
  reassociated_lead uuid := gen_random_uuid(); failed_constraint text;
  case_a uuid := gen_random_uuid(); case_b uuid := gen_random_uuid();
  case_c uuid := gen_random_uuid(); reply_id uuid := gen_random_uuid(); msg_id uuid := gen_random_uuid();
  cutoff timestamptz := '2001-01-01T00:00:00Z';
  r jsonb; k text; c text; old_generation uuid;
BEGIN
  IF current_setting('eventnexus.disposable_quote_purge_proof',true) IS DISTINCT FROM '1'
  THEN RAISE EXCEPTION 'Explicit disposable quote purge proof opt-in required'; END IF;
  -- Refuse on a populated DB, including a mistakenly selected target.
  IF EXISTS (SELECT 1 FROM public.project_leads)
    OR EXISTS (SELECT 1 FROM public.projects)
    OR EXISTS (SELECT 1 FROM eventnexus_billing_private.project_quote_drafts)
    OR to_regnamespace('eventnexus_purge_proof') IS NOT NULL
  THEN RAISE EXCEPTION 'Disposable empty project/lead/quote database required'; END IF;

  BEGIN
    CREATE SCHEMA eventnexus_purge_proof;
    REVOKE ALL ON SCHEMA eventnexus_purge_proof FROM PUBLIC, anon, authenticated, service_role;
    GRANT USAGE ON SCHEMA eventnexus_purge_proof TO service_role;

    -- These tables are proof harness state, not migration proposals. Generation
    -- persists for a retained project but the deleted lead binding is cleared.
    CREATE TABLE eventnexus_purge_proof.admission (
      project_id uuid PRIMARY KEY,
      lead_id uuid,
      generation uuid NOT NULL UNIQUE,
      state text NOT NULL CHECK(state IN ('open','restricted','closed')),
      CHECK((state='closed') = (lead_id IS NULL))
    );
    CREATE TABLE eventnexus_purge_proof.intent (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id uuid NOT NULL, lead_id uuid NOT NULL, generation uuid NOT NULL,
      actor_id uuid NOT NULL, expected_version integer NOT NULL CHECK(expected_version BETWEEN 0 AND 9999),
      expires_at timestamptz NOT NULL
    );
    -- Missing/unknown is never resolved by inferring from an app's lack of issue event.
    CREATE TABLE eventnexus_purge_proof.classification (
      draft_id uuid PRIMARY KEY REFERENCES eventnexus_billing_private.project_quote_drafts(id) ON DELETE CASCADE,
      disposition text NOT NULL CHECK(disposition IN ('internal_unissued_unaccepted','unknown','externally_disclosed','accepted','issued')),
      hold_reason text CHECK(hold_reason IN ('legal_claim','statutory_evidence','pending_review')),
      review_due_at timestamptz,
      CHECK((hold_reason IS NULL) = (review_due_at IS NULL)),
      CHECK(review_due_at IS NULL OR isfinite(review_due_at))
    );
    -- Issuance of such an approval is outside this proof. Only the fixture owner
    -- may create this exact, reviewed case; service role cannot fabricate one.
    CREATE TABLE eventnexus_purge_proof.approval (
      id uuid PRIMARY KEY, actor_id uuid NOT NULL,
      project_id uuid NOT NULL, lead_id uuid NOT NULL, generation uuid NOT NULL,
      cause text NOT NULL CHECK(cause IN ('expired_lead','approved_lead_deletion')),
      cutoff timestamptz,
      expected_count integer NOT NULL CHECK(expected_count BETWEEN 1 AND 10000),
      expected_version integer NOT NULL CHECK(expected_version BETWEEN 1 AND 10000),
      CHECK((cause='expired_lead') = (cutoff IS NOT NULL)),
      CHECK(cutoff IS NULL OR isfinite(cutoff))
    );
    -- Independent synthetic evidence sentinel, no draft/lead FK or policy claim.
    CREATE TABLE eventnexus_purge_proof.issued_evidence(id uuid PRIMARY KEY, marker text NOT NULL);
    ALTER TABLE eventnexus_purge_proof.admission ENABLE ROW LEVEL SECURITY;
    ALTER TABLE eventnexus_purge_proof.intent ENABLE ROW LEVEL SECURITY;
    ALTER TABLE eventnexus_purge_proof.classification ENABLE ROW LEVEL SECURITY;
    ALTER TABLE eventnexus_purge_proof.approval ENABLE ROW LEVEL SECURITY;
    ALTER TABLE eventnexus_purge_proof.issued_evidence ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON ALL TABLES IN SCHEMA eventnexus_purge_proof FROM PUBLIC, anon, authenticated, service_role;

    -- Matching the existing writer/cleanup, acquire actor -> project -> lead
    -- -> admission locks. All entry points re-read the authoritative association.
    CREATE FUNCTION eventnexus_purge_proof.binding(
      actor uuid, project uuid, lead uuid, gen uuid, require_open boolean
    ) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
    DECLARE actual_lead uuid; s text; actual_gen uuid; control_lead uuid;
    BEGIN
      PERFORM 1 FROM public.profiles WHERE id=actor AND role='admin' FOR SHARE;
      IF NOT FOUND THEN RETURN 'forbidden'; END IF;
      IF project IS NULL OR lead IS NULL OR gen IS NULL THEN RETURN 'stale'; END IF;
      SELECT lead_id INTO actual_lead FROM public.projects WHERE id=project FOR UPDATE;
      IF NOT FOUND OR actual_lead IS DISTINCT FROM lead THEN RETURN 'stale'; END IF;
      PERFORM 1 FROM public.project_leads WHERE id=lead FOR UPDATE;
      IF NOT FOUND THEN RETURN 'stale'; END IF;
      SELECT state,generation,lead_id INTO s,actual_gen,control_lead
        FROM eventnexus_purge_proof.admission WHERE project_id=project FOR UPDATE;
      IF NOT FOUND OR actual_gen IS DISTINCT FROM gen OR control_lead IS DISTINCT FROM lead
        OR s='closed' OR (require_open AND s<>'open') THEN RETURN 'stale'; END IF;
      -- Old history on a reassociated project is ambiguous, not a bulk-delete target.
      IF EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts d
        WHERE (d.project_id=project AND d.lead_id<>lead)
          OR (d.lead_id=lead AND d.project_id<>project)) THEN RETURN 'held'; END IF;
      RETURN 'ok';
    END $fn$;

    -- Mint is a private synthetic proof of server-assigned intent; 5 minutes is
    -- a test technical capability lifetime, not a personal-data retention rule.
    CREATE FUNCTION eventnexus_purge_proof.mint(
      actor uuid, project uuid, lead uuid, gen uuid, expected integer
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
    DECLARE k text; v integer; minted uuid;
    BEGIN
      k := eventnexus_purge_proof.binding(actor,project,lead,gen,true);
      IF k<>'ok' THEN RETURN jsonb_build_object('kind',k); END IF;
      SELECT coalesce(max(version),0) INTO v FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=project;
      IF expected IS NULL OR expected NOT BETWEEN 0 AND 9999 OR expected<>v THEN RETURN jsonb_build_object('kind','stale'); END IF;
      INSERT INTO eventnexus_purge_proof.intent(project_id,lead_id,generation,actor_id,expected_version,expires_at)
        VALUES(project,lead,gen,actor,expected,clock_timestamp()+interval '5 minutes') RETURNING id INTO minted;
      RETURN jsonb_build_object('kind','minted','token',minted);
    END $fn$;

    -- A minted intent is bound to the exact actor, association and generation.
    -- The proof never self-certifies an unissued classification: new drafts are unknown.
    CREATE FUNCTION eventnexus_purge_proof.write_draft(
      actor uuid, project uuid, lead uuid, gen uuid, token uuid, expected integer,
      amount bigint, body text
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
    DECLARE k text; intent_row eventnexus_purge_proof.intent%ROWTYPE;
      d eventnexus_billing_private.project_quote_drafts%ROWTYPE; v integer;
    BEGIN
      k := eventnexus_purge_proof.binding(actor,project,lead,gen,true);
      IF k<>'ok' THEN RETURN jsonb_build_object('kind',k); END IF;
      SELECT * INTO intent_row FROM eventnexus_purge_proof.intent WHERE id=token FOR UPDATE;
      IF NOT FOUND OR intent_row.actor_id IS DISTINCT FROM actor
        OR intent_row.project_id IS DISTINCT FROM project OR intent_row.lead_id IS DISTINCT FROM lead
        OR intent_row.generation IS DISTINCT FROM gen OR intent_row.expected_version IS DISTINCT FROM expected
        OR intent_row.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('kind','stale'); END IF;
      IF amount IS NULL OR amount NOT BETWEEN 1 AND 999999999999 OR body IS NULL
        OR char_length(body)>4000 OR body !~ '[^[:space:]]' THEN RETURN jsonb_build_object('kind','invalid'); END IF;
      SELECT * INTO d FROM eventnexus_billing_private.project_quote_drafts WHERE id=token;
      IF FOUND THEN
        IF d.project_id=project AND d.lead_id=lead AND d.recorded_by=actor
          AND d.version=expected+1 AND d.total_minor=amount AND d.scope=body
        THEN RETURN jsonb_build_object('kind','saved','id',d.id,'version',d.version); END IF;
        RETURN jsonb_build_object('kind','conflict');
      END IF;
      SELECT coalesce(max(version),0) INTO v FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=project;
      IF v<>expected THEN RETURN jsonb_build_object('kind','stale'); END IF;
      INSERT INTO eventnexus_billing_private.project_quote_drafts(id,project_id,lead_id,version,currency,total_minor,scope,recorded_by)
        VALUES(token,project,lead,v+1,'EUR',amount,body,actor) ON CONFLICT(id) DO NOTHING;
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','conflict'); END IF;
      INSERT INTO eventnexus_purge_proof.classification(draft_id,disposition) VALUES(token,'unknown');
      RETURN jsonb_build_object('kind','saved','id',token,'version',v+1);
    END $fn$;

    -- Atomic proof operation: one exact fixture-approved lead, no general admin
    -- delete. Approved expiry cutoff is externally supplied; no duration chosen.
    CREATE FUNCTION eventnexus_purge_proof.purge(
      actor uuid, project uuid, lead uuid, gen uuid, case_id uuid
    ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
    DECLARE k text; v_case eventnexus_purge_proof.approval%ROWTYPE;
      v_count integer; v_version integer; removed integer; s text; created timestamptz;
    BEGIN
      k := eventnexus_purge_proof.binding(actor,project,lead,gen,false);
      IF k<>'ok' THEN RETURN jsonb_build_object('kind',k); END IF;
      SELECT * INTO v_case FROM eventnexus_purge_proof.approval WHERE id=case_id FOR UPDATE;
      IF NOT FOUND OR v_case.actor_id IS DISTINCT FROM actor OR v_case.project_id IS DISTINCT FROM project
        OR v_case.lead_id IS DISTINCT FROM lead OR v_case.generation IS DISTINCT FROM gen
      THEN RETURN jsonb_build_object('kind','not_approved'); END IF;
      SELECT state INTO s FROM eventnexus_purge_proof.admission WHERE project_id=project;
      SELECT created_at INTO created FROM public.project_leads WHERE id=lead;
      IF (v_case.cause='approved_lead_deletion' AND s<>'restricted')
        OR (v_case.cause='expired_lead' AND (v_case.cutoff>now() OR created>=v_case.cutoff))
      THEN RETURN jsonb_build_object('kind','not_approved'); END IF;
      -- Inconsistent control records are not silently omitted or erased. A
      -- future case workflow must resolve these under the same lock order.
      IF EXISTS(SELECT 1 FROM eventnexus_purge_proof.intent i
        WHERE (i.project_id=project AND (i.lead_id<>lead OR i.generation<>gen))
          OR (i.lead_id=lead AND i.project_id<>project))
        OR EXISTS(SELECT 1 FROM eventnexus_purge_proof.approval a
        WHERE (a.project_id=project AND (a.lead_id<>lead OR a.generation<>gen))
          OR (a.lead_id=lead AND a.project_id<>project))
      THEN RETURN jsonb_build_object('kind','held'); END IF;
      -- Lock every existing draft and classification within the project binding.
      PERFORM 1 FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=project ORDER BY id FOR UPDATE;
      PERFORM 1 FROM eventnexus_purge_proof.classification c JOIN eventnexus_billing_private.project_quote_drafts d ON c.draft_id=d.id
        WHERE d.project_id=project ORDER BY c.draft_id FOR UPDATE OF c;
      SELECT count(*),coalesce(max(version),0) INTO v_count,v_version
        FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=project;
      IF v_count<>v_case.expected_count OR v_version<>v_case.expected_version
      THEN RETURN jsonb_build_object('kind','stale'); END IF;
      IF EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts d
        LEFT JOIN eventnexus_purge_proof.classification c ON c.draft_id=d.id
        WHERE d.project_id=project AND (d.lead_id<>lead OR c.disposition IS DISTINCT FROM 'internal_unissued_unaccepted'
          OR c.hold_reason IS NOT NULL)) THEN RETURN jsonb_build_object('kind','held'); END IF;

      -- No personal payload, ID, amount or raw approval token in the response.
      -- The close/fresh generation, deletion of all intents/approvals/drafts,
      -- and actual lead removal are an indivisible transaction.
      UPDATE eventnexus_purge_proof.admission SET generation=gen_random_uuid(),state='closed',lead_id=NULL WHERE project_id=project;
      DELETE FROM eventnexus_purge_proof.intent WHERE project_id=project AND generation=gen;
      DELETE FROM eventnexus_purge_proof.approval WHERE project_id=project AND generation=gen;
      DELETE FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=project AND lead_id=lead;
      GET DIAGNOSTICS removed=ROW_COUNT;
      IF removed<>v_count THEN RAISE EXCEPTION 'Purge draft count changed'; END IF;
      DELETE FROM public.project_leads WHERE id=lead;
      IF NOT FOUND THEN RAISE EXCEPTION 'Purge lead changed'; END IF;
      RETURN jsonb_build_object('kind','purged','draftsDeleted',removed,'leadDeleted',1);
    END $fn$;

    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA eventnexus_purge_proof FROM PUBLIC, anon, authenticated, service_role;
    GRANT EXECUTE ON FUNCTION eventnexus_purge_proof.mint(uuid,uuid,uuid,uuid,integer),
      eventnexus_purge_proof.write_draft(uuid,uuid,uuid,uuid,uuid,integer,bigint,text),
      eventnexus_purge_proof.purge(uuid,uuid,uuid,uuid,uuid) TO service_role;
    -- A replacement cannot coexist with an unbound legacy writer. The proof
    -- revokes both wrappers transactionally; actual deployed base is untouched.
    REVOKE EXECUTE ON FUNCTION public.record_project_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text),
      eventnexus_billing_private.record_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text) FROM service_role;

    INSERT INTO auth.users(id,email) VALUES(a,'fixture-'||a||'@example.test'),(b,'fixture-'||b||'@example.test'),(u,'fixture-'||u||'@example.test');
    INSERT INTO public.profiles(id,role) VALUES(a,'admin'),(b,'admin'),(u,'user');
    INSERT INTO public.project_leads(id,created_at,full_name,email,idea_description,project_type) VALUES
      (l,cutoff-interval '1 day','Old fixture','old@example.test','Synthetic','company_website'),
      (l2,cutoff,'At cutoff','same@example.test','Synthetic','company_website'),
      (l3,now(),'Manual request','manual@example.test','Synthetic','company_website');
    INSERT INTO public.projects(id,lead_id,status) VALUES(p,l,'new'),(p2,l2,'new'),(p3,l3,'new');
    INSERT INTO eventnexus_purge_proof.admission VALUES(p,l,g,'open'),(p2,l2,g2,'open'),(p3,l3,g3,'open');
    INSERT INTO eventnexus_purge_proof.issued_evidence VALUES(p,'Independent synthetic evidence stays');
    INSERT INTO public.project_manual_replies(id,project_id,lead_id,recorded_by,reported_sender,reported_recipient,received_date,subject,body)
      VALUES(reply_id,p,l,a,'old@example.test','team@example.test',current_date,'Synthetic','Fixture');
    INSERT INTO public.project_messages(id,project_id,sender_email,subject,body) VALUES(msg_id,p,'team@example.test','Synthetic','Fixture');

    -- Deny browser roles and direct service DML/approval manufacture.
    FOREACH k IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_schema_privilege(k,'eventnexus_purge_proof','USAGE')
        OR has_function_privilege(k,'eventnexus_purge_proof.purge(uuid,uuid,uuid,uuid,uuid)','EXECUTE')
      THEN RAISE EXCEPTION 'Browser role can access proof'; END IF;
    END LOOP;
    IF has_table_privilege('service_role','eventnexus_purge_proof.approval','INSERT')
      OR has_table_privilege('service_role','eventnexus_purge_proof.classification','UPDATE')
      OR has_table_privilege('service_role','eventnexus_purge_proof.intent','INSERT')
      OR has_table_privilege('service_role','eventnexus_purge_proof.admission','UPDATE')
      OR has_table_privilege('service_role','eventnexus_billing_private.project_quote_drafts','DELETE')
      OR has_function_privilege('service_role','public.record_project_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)','EXECUTE')
      OR has_function_privilege('service_role','eventnexus_billing_private.record_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)','EXECUTE')
    THEN RAISE EXCEPTION 'Direct mutation or legacy writer accessible'; END IF;
    SET LOCAL ROLE anon;
    BEGIN
      PERFORM eventnexus_purge_proof.purge(a,p,l,g,case_a);
      RAISE EXCEPTION 'Anon invoked purge'; EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RESET ROLE;
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM eventnexus_purge_proof.mint(a,p,l,g,0);
      RAISE EXCEPTION 'Authenticated invoked mint'; EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RESET ROLE;
    SET LOCAL ROLE service_role;
    BEGIN
      PERFORM public.record_project_quote_draft(p,l,gen_random_uuid(),a,0,1,'legacy');
      RAISE EXCEPTION 'Legacy writer invoked'; EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
      INSERT INTO eventnexus_purge_proof.approval VALUES(case_a,a,p,l,g,'expired_lead',cutoff,1,1);
      RAISE EXCEPTION 'Service fabricated approval'; EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    IF eventnexus_purge_proof.mint(u,p,l,g,0)->>'kind' IS DISTINCT FROM 'forbidden'
      OR eventnexus_purge_proof.purge(u,p,l,g,case_a)->>'kind' IS DISTINCT FROM 'forbidden'
      OR eventnexus_purge_proof.mint(a,p,l,g2,0)->>'kind' IS DISTINCT FROM 'stale'
      OR eventnexus_purge_proof.mint(a,p,l2,g,0)->>'kind' IS DISTINCT FROM 'stale'
      OR eventnexus_purge_proof.purge(a,p,l,g,case_a)->>'kind' IS DISTINCT FROM 'not_approved'
    THEN RAISE EXCEPTION 'Unapproved or wrong-bound admission/purge accepted'; END IF;
    r:=eventnexus_purge_proof.mint(a,p,l,g,0); scope1:=(r->>'token')::uuid;
    IF r->>'kind' IS DISTINCT FROM 'minted' OR scope1 IS NULL THEN RAISE EXCEPTION 'Mint failed'; END IF;
    IF eventnexus_purge_proof.write_draft(b,p,l,g,scope1,0,123,'Private fixture scope')->>'kind' IS DISTINCT FROM 'stale'
      OR eventnexus_purge_proof.write_draft(a,p2,l2,g2,scope1,0,123,'Private fixture scope')->>'kind' IS DISTINCT FROM 'stale'
      OR eventnexus_purge_proof.write_draft(a,p,l,g,gen_random_uuid(),0,123,'Private fixture scope')->>'kind' IS DISTINCT FROM 'stale'
      OR eventnexus_purge_proof.write_draft(a,p,l,g,scope1,1,123,'Private fixture scope')->>'kind' IS DISTINCT FROM 'stale'
    THEN RAISE EXCEPTION 'Unminted/cross-actor/cross-binding intent accepted'; END IF;
    r:=eventnexus_purge_proof.write_draft(a,p,l,g,scope1,0,123,'Private fixture scope');
    IF r IS DISTINCT FROM jsonb_build_object('kind','saved','id',scope1,'version',1)
      OR eventnexus_purge_proof.write_draft(a,p,l,g,scope1,0,123,'Private fixture scope') IS DISTINCT FROM r
      OR eventnexus_purge_proof.write_draft(a,p,l,g,scope1,0,124,'Modified') ->>'kind' IS DISTINCT FROM 'conflict'
    THEN RAISE EXCEPTION 'Generation-bound replay contract failed'; END IF;
    stale_token:=(eventnexus_purge_proof.mint(a,p,l,g,1)->>'token')::uuid;
    scope2:=(eventnexus_purge_proof.mint(a,p,l,g,1)->>'token')::uuid;
    r:=eventnexus_purge_proof.write_draft(a,p,l,g,scope2,1,456,'Second private fixture');
    IF r IS DISTINCT FROM jsonb_build_object('kind','saved','id',scope2,'version',2)
      OR eventnexus_purge_proof.write_draft(a,p,l,g,stale_token,1,1,'Stale version')->>'kind' IS DISTINCT FROM 'stale'
      OR eventnexus_purge_proof.write_draft(a,p,l,g,scope1,0,123,'Private fixture scope') IS DISTINCT FROM jsonb_build_object('kind','saved','id',scope1,'version',1)
    THEN RAISE EXCEPTION 'Second version or exact/stale replay failed'; END IF;
    expired_token:=(eventnexus_purge_proof.mint(a,p,l,g,2)->>'token')::uuid;
    other_draft:=(eventnexus_purge_proof.mint(a,p2,l2,g2,0)->>'token')::uuid;
    IF eventnexus_purge_proof.write_draft(a,p2,l2,g2,other_draft,0,789,'Unrelated private fixture')->>'kind' IS DISTINCT FROM 'saved'
    THEN RAISE EXCEPTION 'Other draft failed'; END IF;
    scope3:=(eventnexus_purge_proof.mint(a,p3,l3,g3,0)->>'token')::uuid;
    IF eventnexus_purge_proof.write_draft(a,p3,l3,g3,scope3,0,321,'Manual fixture')->>'kind' IS DISTINCT FROM 'saved'
    THEN RAISE EXCEPTION 'Manual fixture failed'; END IF;
    RESET ROLE;

    -- Recheck actor live, cutoff, exact approved snapshot, missing/unknown/hold/issued.
    UPDATE eventnexus_purge_proof.intent SET expires_at=clock_timestamp()-interval '1 second' WHERE id=expired_token;
    INSERT INTO eventnexus_purge_proof.approval VALUES
      (case_a,a,p,l,g,'expired_lead',cutoff,1,1),
      (case_b,a,p2,l2,g2,'expired_lead',cutoff,1,1),
      (case_c,a,p3,l3,g3,'approved_lead_deletion',NULL,1,1);
    SET LOCAL ROLE service_role;
    IF eventnexus_purge_proof.write_draft(a,p,l,g,expired_token,2,1,'Expired')->>'kind' IS DISTINCT FROM 'stale'
      OR eventnexus_purge_proof.purge(a,p,l,g,case_a)->>'kind' IS DISTINCT FROM 'stale'
      OR eventnexus_purge_proof.purge(a,p2,l2,g2,case_b)->>'kind' IS DISTINCT FROM 'not_approved'
      OR eventnexus_purge_proof.purge(a,p3,l3,g3,case_c)->>'kind' IS DISTINCT FROM 'not_approved'
      OR eventnexus_purge_proof.purge(b,p,l,g,case_a)->>'kind' IS DISTINCT FROM 'not_approved'
      OR eventnexus_purge_proof.purge(a,p,l,g,case_b)->>'kind' IS DISTINCT FROM 'not_approved'
    THEN RAISE EXCEPTION 'Stale snapshot/cutoff/actor/request fence bypassed'; END IF;
    RESET ROLE;
    UPDATE eventnexus_purge_proof.approval SET expected_count=2,expected_version=2 WHERE id=case_a;
    UPDATE eventnexus_purge_proof.approval SET cutoff=now()+interval '1 day' WHERE id=case_b;
    SET LOCAL ROLE service_role;
    IF eventnexus_purge_proof.purge(a,p2,l2,g2,case_b)->>'kind' IS DISTINCT FROM 'not_approved'
    THEN RAISE EXCEPTION 'Future expiry cutoff accepted'; END IF;
    RESET ROLE;
    UPDATE eventnexus_purge_proof.approval SET cutoff='2001-01-01T00:00:00Z' WHERE id=case_b;

    -- A project reassociated before the purge cannot grant authority over the
    -- new lead or hide its old drafts. Restore only the synthetic association.
    INSERT INTO public.project_leads(id,full_name,email,idea_description,project_type)
      VALUES(reassociated_lead,'Temporary changed binding','changed@example.test','Synthetic','company_website');
    UPDATE public.projects SET lead_id=reassociated_lead WHERE id=p;
    SET LOCAL ROLE service_role;
    IF eventnexus_purge_proof.purge(a,p,l,g,case_a)->>'kind' IS DISTINCT FROM 'stale'
    THEN RAISE EXCEPTION 'Reassociated project accepted old authorisation'; END IF;
    RESET ROLE;
    UPDATE eventnexus_purge_proof.admission SET lead_id=reassociated_lead WHERE project_id=p;
    SET LOCAL ROLE service_role;
    IF eventnexus_purge_proof.mint(a,p,reassociated_lead,g,2)->>'kind' IS DISTINCT FROM 'held'
    THEN RAISE EXCEPTION 'Old versions ignored after reassociation'; END IF;
    RESET ROLE;
    UPDATE eventnexus_purge_proof.admission SET lead_id=l WHERE project_id=p;
    UPDATE public.projects SET lead_id=l WHERE id=p;
    DELETE FROM public.project_leads WHERE id=reassociated_lead;
    UPDATE public.profiles SET role='user' WHERE id=a;
    SET LOCAL ROLE service_role;
    IF eventnexus_purge_proof.purge(a,p,l,g,case_a)->>'kind' IS DISTINCT FROM 'forbidden' THEN RAISE EXCEPTION 'Revoked admin can purge'; END IF;
    RESET ROLE;
    UPDATE public.profiles SET role='admin' WHERE id=a;
    UPDATE eventnexus_purge_proof.classification SET disposition='internal_unissued_unaccepted' WHERE draft_id=scope1;
    FOREACH c IN ARRAY ARRAY['unknown','externally_disclosed','accepted','issued'] LOOP
      UPDATE eventnexus_purge_proof.classification SET disposition=c WHERE draft_id=scope2;
      SET LOCAL ROLE service_role;
      IF eventnexus_purge_proof.purge(a,p,l,g,case_a)->>'kind' IS DISTINCT FROM 'held' THEN RAISE EXCEPTION 'Ambiguous/issued classification purged'; END IF;
      RESET ROLE;
    END LOOP;
    DELETE FROM eventnexus_purge_proof.classification WHERE draft_id=scope2;
    SET LOCAL ROLE service_role;
    IF eventnexus_purge_proof.purge(a,p,l,g,case_a)->>'kind' IS DISTINCT FROM 'held' THEN RAISE EXCEPTION 'Missing classification treated as eligible'; END IF;
    RESET ROLE;
    INSERT INTO eventnexus_purge_proof.classification VALUES(scope2,'internal_unissued_unaccepted','legal_claim',now()-interval '1 day');
    SET LOCAL ROLE service_role;
    IF eventnexus_purge_proof.purge(a,p,l,g,case_a)->>'kind' IS DISTINCT FROM 'held' THEN RAISE EXCEPTION 'Overdue legal hold automatically ignored'; END IF;
    RESET ROLE;
    IF (SELECT count(*) FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=p)<>2
      OR NOT EXISTS(SELECT 1 FROM eventnexus_purge_proof.admission WHERE project_id=p AND generation=g AND state='open')
    THEN RAISE EXCEPTION 'Denied operation mutated draft or generation'; END IF;
    UPDATE eventnexus_purge_proof.classification SET hold_reason=NULL,review_due_at=NULL WHERE draft_id=scope2;
    INSERT INTO eventnexus_purge_proof.intent(project_id,lead_id,generation,actor_id,expected_version,expires_at)
      VALUES(p,l,g2,a,2,clock_timestamp());
    SET LOCAL ROLE service_role;
    IF eventnexus_purge_proof.purge(a,p,l,g,case_a)->>'kind' IS DISTINCT FROM 'held'
    THEN RAISE EXCEPTION 'Inconsistent old-generation intent silently omitted'; END IF;
    RESET ROLE;
    DELETE FROM eventnexus_purge_proof.intent WHERE project_id=p AND generation=g2;

    -- A later failure in the existing lead delete must roll back the already
    -- attempted generation close/draft removal, not leave a partial erasure.
    CREATE TABLE eventnexus_purge_proof.late_fk_fixture (
      lead_id uuid PRIMARY KEY REFERENCES public.project_leads(id) ON DELETE RESTRICT
    );
    ALTER TABLE eventnexus_purge_proof.late_fk_fixture ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON eventnexus_purge_proof.late_fk_fixture FROM PUBLIC, anon, authenticated, service_role;
    INSERT INTO eventnexus_purge_proof.late_fk_fixture VALUES(l);
    BEGIN
      SET LOCAL ROLE service_role;
      PERFORM eventnexus_purge_proof.purge(a,p,l,g,case_a);
      RAISE EXCEPTION 'Late lead FK failure did not occur';
    EXCEPTION WHEN foreign_key_violation OR restrict_violation THEN
      GET STACKED DIAGNOSTICS failed_constraint=CONSTRAINT_NAME;
      IF failed_constraint IS DISTINCT FROM 'late_fk_fixture_lead_id_fkey' THEN RAISE; END IF;
    END;
    IF (SELECT count(*) FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=p)<>2
      OR NOT EXISTS(SELECT 1 FROM eventnexus_purge_proof.admission WHERE project_id=p AND generation=g AND state='open')
      OR NOT EXISTS(SELECT 1 FROM eventnexus_purge_proof.approval WHERE id=case_a)
      OR NOT EXISTS(SELECT 1 FROM eventnexus_purge_proof.intent WHERE id=scope1)
    THEN RAISE EXCEPTION 'Late FK failure left partial purge'; END IF;
    DELETE FROM eventnexus_purge_proof.late_fk_fixture WHERE lead_id=l;

    -- Rollback after tentative successful close+delete restores every boundary.
    BEGIN
      SET LOCAL ROLE service_role;
      r:=eventnexus_purge_proof.purge(a,p,l,g,case_a);
      IF r IS DISTINCT FROM jsonb_build_object('kind','purged','draftsDeleted',2,'leadDeleted',1)
      THEN RAISE EXCEPTION 'Tentative purge failed: %',r; END IF;
      RESET ROLE;
      RAISE SQLSTATE 'PZ241' USING MESSAGE='Inject rollback after tentative purge';
    EXCEPTION WHEN SQLSTATE 'PZ241' THEN NULL;
    END;
    IF (SELECT count(*) FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=p)<>2
      OR NOT EXISTS(SELECT 1 FROM eventnexus_purge_proof.approval WHERE id=case_a)
      OR NOT EXISTS(SELECT 1 FROM eventnexus_purge_proof.intent WHERE id=scope1)
      OR NOT EXISTS(SELECT 1 FROM eventnexus_purge_proof.admission WHERE project_id=p AND generation=g AND state='open')
      OR NOT EXISTS(SELECT 1 FROM public.project_leads WHERE id=l)
      OR NOT EXISTS(SELECT 1 FROM public.project_manual_replies WHERE id=reply_id)
    THEN RAISE EXCEPTION 'Atomic rollback failed'; END IF;

    SET LOCAL ROLE service_role;
    r:=eventnexus_purge_proof.purge(a,p,l,g,case_a);
    IF r IS DISTINCT FROM jsonb_build_object('kind','purged','draftsDeleted',2,'leadDeleted',1)
      OR eventnexus_purge_proof.purge(a,p,l,g,case_a)->>'kind' IS DISTINCT FROM 'stale'
      OR eventnexus_purge_proof.write_draft(a,p,l,g,scope1,0,123,'Private fixture scope')->>'kind' IS DISTINCT FROM 'stale'
      OR eventnexus_purge_proof.mint(a,p,l,g,0)->>'kind' IS DISTINCT FROM 'stale'
    THEN RAISE EXCEPTION 'Purge replay/recreation failed: %',r; END IF;
    RESET ROLE;
    SELECT generation INTO old_generation FROM eventnexus_purge_proof.admission WHERE project_id=p;
    IF old_generation=g OR EXISTS(SELECT 1 FROM eventnexus_purge_proof.admission WHERE project_id=p AND (lead_id IS NOT NULL OR state<>'closed'))
      OR EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=p)
      OR EXISTS(SELECT 1 FROM eventnexus_purge_proof.intent WHERE project_id=p)
      OR EXISTS(SELECT 1 FROM eventnexus_purge_proof.approval WHERE project_id=p)
      OR EXISTS(SELECT 1 FROM eventnexus_purge_proof.classification WHERE draft_id IN(scope1,scope2))
      OR EXISTS(SELECT 1 FROM public.project_leads WHERE id=l)
      OR EXISTS(SELECT 1 FROM public.project_manual_replies WHERE id=reply_id)
      OR NOT EXISTS(SELECT 1 FROM public.projects WHERE id=p AND lead_id IS NULL AND status='new')
      OR NOT EXISTS(SELECT 1 FROM public.project_messages WHERE id=msg_id AND project_id=p)
      OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts WHERE id=other_draft AND scope='Unrelated private fixture')
      OR NOT EXISTS(SELECT 1 FROM eventnexus_purge_proof.issued_evidence WHERE id=p AND marker='Independent synthetic evidence stays')
    THEN RAISE EXCEPTION 'Purge leaked history or changed independent evidence'; END IF;

    -- New binding requires explicitly renewed purpose; old gen/intent cannot be
    -- reused even after version numbering restarts (fixture owner does setup).
    l:=gen_random_uuid();
    INSERT INTO public.project_leads(id,full_name,email,idea_description,project_type) VALUES(l,'Fresh fixture','fresh@example.test','Synthetic','company_website');
    UPDATE public.projects SET lead_id=l WHERE id=p;
    UPDATE eventnexus_purge_proof.admission SET generation=gen_random_uuid(),lead_id=l,state='open' WHERE project_id=p RETURNING generation INTO old_generation;
    SET LOCAL ROLE service_role;
    IF eventnexus_purge_proof.write_draft(a,p,l,old_generation,scope1,0,123,'Private fixture scope')->>'kind' IS DISTINCT FROM 'stale'
      OR eventnexus_purge_proof.mint(a,p,l,g,0)->>'kind' IS DISTINCT FROM 'stale'
    THEN RAISE EXCEPTION 'New binding resurrected old intent'; END IF;
    r:=eventnexus_purge_proof.mint(a,p,l,old_generation,0);
    IF r->>'kind' IS DISTINCT FROM 'minted' OR (r->>'token')::uuid=scope1 THEN RAISE EXCEPTION 'Fresh intent not issued'; END IF;
    IF eventnexus_purge_proof.write_draft(a,p,l,old_generation,(r->>'token')::uuid,0,999,'Fresh synthetic draft')->>'kind' IS DISTINCT FROM 'saved'
    THEN RAISE EXCEPTION 'Fresh generation version one failed'; END IF;
    RESET ROLE;

    -- Explicit approved manual deletion is fenced before this operation.
    UPDATE eventnexus_purge_proof.admission SET state='restricted' WHERE project_id=p3;
    UPDATE eventnexus_purge_proof.classification SET disposition='internal_unissued_unaccepted' WHERE draft_id=scope3;
    SET LOCAL ROLE service_role;
    IF eventnexus_purge_proof.mint(a,p3,l3,g3,1)->>'kind' IS DISTINCT FROM 'stale'
      OR eventnexus_purge_proof.write_draft(a,p3,l3,g3,scope3,0,321,'Manual fixture')->>'kind' IS DISTINCT FROM 'stale'
    THEN RAISE EXCEPTION 'Restricted request permits new or replayed draft'; END IF;
    IF eventnexus_purge_proof.purge(a,p3,l3,g3,case_c) IS DISTINCT FROM jsonb_build_object('kind','purged','draftsDeleted',1,'leadDeleted',1)
    THEN RAISE EXCEPTION 'Approved manual deletion failed'; END IF;
    RESET ROLE;
    IF EXISTS(SELECT 1 FROM public.project_leads WHERE id=l3)
      OR EXISTS(SELECT 1 FROM eventnexus_purge_proof.intent WHERE project_id=p3)
      OR NOT EXISTS(SELECT 1 FROM public.projects WHERE id=p3 AND lead_id IS NULL)
    THEN RAISE EXCEPTION 'Manual deletion residual fixture data'; END IF;

    RAISE SQLSTATE 'PZ240' USING MESSAGE='Rollback all synthetic proof objects and records';
  EXCEPTION WHEN SQLSTATE 'PZ240' THEN
    RAISE NOTICE 'PAY-001 synthetic generation, fenced mint/write/replay, exact case classification/hold, atomic expiry/manual purge and rollback passed';
  END;
  IF to_regnamespace('eventnexus_purge_proof') IS NOT NULL
    OR EXISTS(SELECT 1 FROM public.project_leads)
    OR EXISTS(SELECT 1 FROM public.projects)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts)
    OR EXISTS(SELECT 1 FROM public.profiles WHERE id IN(a,b,u))
    OR EXISTS(SELECT 1 FROM auth.users WHERE id IN(a,b,u))
    OR NOT has_function_privilege('service_role','public.record_project_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)','EXECUTE')
  THEN RAISE EXCEPTION 'Proof fixtures or ACL changes escaped rollback'; END IF;
END $proof$;
