BEGIN;
-- PAY-001: separately enabled owner-only internal working lane. Origin proves
-- the application path, NOT external disclosure, issuance, acceptance or legal
-- retention. No backfill or classification, no issuance/purge/payment.
CREATE TABLE eventnexus_billing_private.quote_working_activation (
  singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false
);
INSERT INTO eventnexus_billing_private.quote_working_activation(singleton) VALUES(true);
ALTER TABLE eventnexus_billing_private.quote_read_admission ADD COLUMN owner_working boolean NOT NULL DEFAULT false;
CREATE TABLE eventnexus_billing_private.quote_working_admissions (
  project_id uuid PRIMARY KEY REFERENCES public.projects(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL UNIQUE REFERENCES public.project_leads(id) ON DELETE CASCADE,
  generation uuid NOT NULL UNIQUE,
  authority_generation uuid NOT NULL,
  actor_id uuid NOT NULL,
  admitted_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(admitted_at))
);
CREATE TABLE eventnexus_billing_private.quote_working_origins (
  draft_id uuid PRIMARY KEY REFERENCES eventnexus_billing_private.project_quote_drafts(id) ON DELETE CASCADE,
  project_id uuid NOT NULL, lead_id uuid NOT NULL, generation uuid NOT NULL,
  authority_generation uuid NOT NULL, actor_id uuid NOT NULL,
  version integer NOT NULL CHECK(version BETWEEN 1 AND 10000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(created_at))
);
ALTER TABLE eventnexus_billing_private.quote_working_activation ENABLE ROW LEVEL SECURITY;
ALTER TABLE eventnexus_billing_private.quote_working_admissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE eventnexus_billing_private.quote_working_origins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON eventnexus_billing_private.quote_working_activation,eventnexus_billing_private.quote_working_admissions,eventnexus_billing_private.quote_working_origins FROM PUBLIC,anon,authenticated,service_role;

-- Preserve prior entry points for their original lane; never allow them to
-- create unmarked drafts on the owner-only lane, even in an admission race.
CREATE FUNCTION eventnexus_billing_private.lock_quote_binding_internal(
  actor uuid, project uuid, lead uuid, working boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE actual_lead uuid; gen uuid; admitted_working boolean;
BEGIN
  PERFORM 1 FROM public.profiles WHERE id=actor AND role='admin' FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','forbidden'); END IF;
  PERFORM 1 FROM eventnexus_billing_private.quote_read_activation WHERE singleton AND enabled FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  PERFORM 1 FROM eventnexus_billing_private.quote_write_activation WHERE singleton AND enabled FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  IF project IS NULL OR lead IS NULL THEN RETURN jsonb_build_object('kind','invalid'); END IF;
  SELECT lead_id INTO actual_lead FROM public.projects WHERE id=project FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
  IF actual_lead IS DISTINCT FROM lead THEN RETURN jsonb_build_object('kind','stale'); END IF;
  PERFORM 1 FROM public.project_leads WHERE id=lead FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','stale'); END IF;
  SELECT generation,owner_working INTO gen,admitted_working FROM eventnexus_billing_private.quote_read_admission
    WHERE project_id=project AND lead_id=lead AND state='open' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  -- Project lock serializes old entry points against controlled admission.
  IF admitted_working IS DISTINCT FROM working OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_working_admissions WHERE project_id=project) IS DISTINCT FROM working
  THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  IF EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts d
      WHERE (d.project_id=project AND d.lead_id<>lead) OR (d.lead_id=lead AND d.project_id<>project))
  THEN RETURN jsonb_build_object('kind','held'); END IF;
  PERFORM d.id FROM eventnexus_billing_private.project_quote_drafts d
    WHERE d.project_id=project ORDER BY d.version FOR SHARE;
  PERFORM a.draft_id FROM eventnexus_billing_private.quote_read_attestation a
    JOIN eventnexus_billing_private.project_quote_drafts d ON d.id=a.draft_id
    WHERE d.project_id=project ORDER BY d.version FOR SHARE OF a;
  RETURN jsonb_build_object('kind','ok','generation',gen);
END $fn$;
REVOKE ALL ON FUNCTION eventnexus_billing_private.lock_quote_binding_internal(uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION eventnexus_billing_private.lock_quote_write_binding(actor uuid,project uuid,lead uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $fn$
  SELECT eventnexus_billing_private.lock_quote_binding_internal(actor,project,lead,false)
$fn$;
REVOKE ALL ON FUNCTION eventnexus_billing_private.lock_quote_write_binding(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION eventnexus_billing_private.read_project_quote_drafts(
  p_actor_id uuid,p_project_id uuid,p_expected_lead_id uuid
) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $fn$
  WITH actor_ok AS MATERIALIZED (
    SELECT 1 FROM public.profiles WHERE id=p_actor_id AND role='admin'
  ), binding AS MATERIALIZED (
    SELECT p.id,p.lead_id,a.generation
    FROM public.projects p
    JOIN public.project_leads l ON l.id=p.lead_id
    JOIN eventnexus_billing_private.quote_read_admission a ON a.project_id=p.id AND a.lead_id=l.id
    WHERE p.id=p_project_id AND p.lead_id=p_expected_lead_id AND a.state='open' AND NOT a.owner_working
      AND NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_working_admissions wa WHERE wa.project_id=p.id)
      AND EXISTS(SELECT 1 FROM actor_ok)
      AND EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_activation WHERE singleton AND enabled)
  ), bad AS (
    SELECT 1 FROM binding b
    JOIN eventnexus_billing_private.project_quote_drafts d ON d.project_id=b.id OR d.lead_id=b.lead_id
    LEFT JOIN eventnexus_billing_private.quote_read_attestation a ON a.draft_id=d.id
    WHERE d.project_id<>b.id OR d.lead_id<>b.lead_id
      OR a.project_id IS DISTINCT FROM b.id OR a.lead_id IS DISTINCT FROM b.lead_id
      OR a.generation IS DISTINCT FROM b.generation
      OR a.actor_id IS DISTINCT FROM d.recorded_by
      OR a.expected_version IS DISTINCT FROM d.version-1
      OR a.disposition IS DISTINCT FROM 'internal_unissued_unaccepted'
      OR a.hold_reason IS NOT NULL OR NOT isfinite(d.recorded_at)
  ), bounded AS MATERIALIZED (
    SELECT d.version,d.total_minor,d.scope,d.recorded_at
    FROM binding b JOIN eventnexus_billing_private.project_quote_drafts d
      ON d.project_id=b.id AND d.lead_id=b.lead_id
    WHERE NOT EXISTS(SELECT 1 FROM bad)
    ORDER BY d.version DESC LIMIT 11
  )
  SELECT CASE
    WHEN NOT EXISTS(SELECT 1 FROM actor_ok) THEN jsonb_build_object('kind','forbidden')
    WHEN NOT EXISTS(SELECT 1 FROM public.projects WHERE id=p_project_id) THEN jsonb_build_object('kind','not_found')
    WHEN NOT EXISTS(SELECT 1 FROM binding) OR EXISTS(SELECT 1 FROM bad) THEN jsonb_build_object('kind','unavailable')
    ELSE jsonb_build_object(
      'kind','ok','history',coalesce((SELECT jsonb_agg(jsonb_build_object(
        'version',r.version,'totalMinor',r.total_minor::text,
        'recordedAt',to_char(r.recorded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      ) ORDER BY r.version DESC) FROM
        (SELECT version,total_minor,recorded_at FROM bounded ORDER BY version DESC LIMIT 10) r),'[]'::jsonb),
      'hasMore',(SELECT count(*)>10 FROM bounded),
      'latestScope',(SELECT scope FROM bounded ORDER BY version DESC LIMIT 1))
    END
$fn$;
CREATE OR REPLACE FUNCTION eventnexus_billing_private.owner_quote_confirmation_snapshot(
  actor uuid, project uuid, lead uuid
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $fn$
DECLARE authz eventnexus_billing_private.quote_owner_authority%ROWTYPE;
  gen uuid; d eventnexus_billing_private.project_quote_drafts%ROWTYPE;
  a eventnexus_billing_private.quote_read_attestation%ROWTYPE;
  binding text; done boolean;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role='admin')
    THEN RETURN jsonb_build_object('kind','forbidden'); END IF;
  SELECT * INTO authz FROM eventnexus_billing_private.quote_owner_authority
    WHERE singleton AND enabled AND actor_id=actor;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','forbidden'); END IF;
  IF NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_activation WHERE singleton AND enabled)
    OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_write_activation WHERE singleton AND enabled)
    THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  IF EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_admission WHERE project_id=project AND owner_working) OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_working_admissions WHERE project_id=project) THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  SELECT ad.generation INTO gen FROM public.projects p
    JOIN public.project_leads l ON l.id=p.lead_id
    JOIN eventnexus_billing_private.quote_read_admission ad ON ad.project_id=p.id AND ad.lead_id=l.id
    WHERE p.id=project AND p.lead_id=lead AND ad.state='open';
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  SELECT * INTO d FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=project ORDER BY version DESC LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','empty'); END IF;
  IF NOT eventnexus_billing_private.quote_write_history_ready(project,lead,gen,true)
    OR EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts pd
      JOIN eventnexus_billing_private.quote_read_attestation pa ON pa.draft_id=pd.id
      WHERE pd.project_id=project AND pd.version<d.version
        AND pa.disposition IS DISTINCT FROM 'internal_unissued_unaccepted')
    THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  SELECT * INTO a FROM eventnexus_billing_private.quote_read_attestation WHERE draft_id=d.id;
  IF NOT FOUND OR a.disposition NOT IN ('unknown','internal_unissued_unaccepted')
    THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  binding:=encode(sha256(convert_to(concat_ws('|','owner-commercial-v1',actor,authz.generation,project,lead,gen,d.id,d.version,a.disposition),'UTF8')),'hex');
  SELECT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_owner_confirmations c
    WHERE c.draft_id=d.id AND c.authority_generation=authz.generation AND c.actor_id=actor
      AND c.admission_generation=gen AND c.version=d.version) INTO done;
  RETURN jsonb_build_object('kind',CASE WHEN done THEN 'confirmed' ELSE 'pending' END,
    'reviewBinding',binding,'version',d.version,'totalMinor',d.total_minor::text,'scope',d.scope);
END $fn$;

-- Snapshot is owner-only and side-effect-free. All prior rows must have exact
-- minted origin and commercial acknowledgement; latest can be pending.
CREATE FUNCTION eventnexus_billing_private.working_quote_snapshot(actor uuid,project uuid,lead uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $fn$
DECLARE authz eventnexus_billing_private.quote_owner_authority%ROWTYPE;
  wa eventnexus_billing_private.quote_working_admissions%ROWTYPE;
  d eventnexus_billing_private.project_quote_drafts%ROWTYPE; gen uuid; p_status text;
  latest integer; done boolean; binding text;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role='admin')
    THEN RETURN jsonb_build_object('kind','forbidden'); END IF;
  SELECT * INTO authz FROM eventnexus_billing_private.quote_owner_authority WHERE singleton AND enabled AND actor_id=actor;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','forbidden'); END IF;
  IF NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_working_activation WHERE singleton AND enabled)
    OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_activation WHERE singleton AND enabled)
    OR NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_write_activation WHERE singleton AND enabled)
    THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  SELECT p.status INTO p_status FROM public.projects p JOIN public.project_leads l ON l.id=p.lead_id WHERE p.id=project AND p.lead_id=lead;
  IF NOT FOUND OR p_status NOT IN ('new','reviewed') THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  SELECT * INTO wa FROM eventnexus_billing_private.quote_working_admissions WHERE project_id=project;
  IF NOT FOUND THEN
    IF EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_admission WHERE project_id=project OR lead_id=lead)
      OR EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=project OR lead_id=lead)
      OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_write_pending WHERE project_id=project OR lead_id=lead)
      OR EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_working_admissions WHERE lead_id=lead)
      THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
    binding:=encode(sha256(convert_to(concat_ws('|','work-admission-v1',actor,authz.generation,project,lead),'UTF8')),'hex');
    RETURN jsonb_build_object('kind','eligible','admissionBinding',binding);
  END IF;
  IF wa.lead_id IS DISTINCT FROM lead OR wa.actor_id IS DISTINCT FROM actor OR wa.authority_generation IS DISTINCT FROM authz.generation
    THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  SELECT generation INTO gen FROM eventnexus_billing_private.quote_read_admission WHERE project_id=project AND lead_id=lead AND state='open' AND owner_working;
  IF NOT FOUND OR gen IS DISTINCT FROM wa.generation THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  IF NOT eventnexus_billing_private.quote_write_history_ready(project,lead,gen,true)
    THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  SELECT coalesce(max(version),0) INTO latest FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=project;
  IF EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts pd
      LEFT JOIN eventnexus_billing_private.quote_working_origins org ON org.draft_id=pd.id
      JOIN eventnexus_billing_private.quote_read_attestation att ON att.draft_id=pd.id
      WHERE pd.project_id=project AND (org.project_id IS DISTINCT FROM project OR org.lead_id IS DISTINCT FROM lead
        OR org.generation IS DISTINCT FROM gen OR org.authority_generation IS DISTINCT FROM authz.generation
        OR org.actor_id IS DISTINCT FROM actor OR pd.recorded_by IS DISTINCT FROM actor OR org.version IS DISTINCT FROM pd.version
        OR att.disposition IS DISTINCT FROM 'unknown'
        OR (pd.version<latest AND NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_owner_confirmations c
          WHERE c.draft_id=pd.id AND c.authority_generation=authz.generation AND c.actor_id=actor AND c.admission_generation=gen AND c.version=pd.version))))
    THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  IF latest=0 THEN RETURN jsonb_build_object('kind','empty'); END IF;
  SELECT * INTO d FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=project AND version=latest;
  binding:=encode(sha256(convert_to(jsonb_build_array('work-commercial-v1',actor,authz.generation,project,lead,gen,d.id,d.version,d.total_minor,d.scope)::text,'UTF8')),'hex');
  SELECT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_owner_confirmations c
    WHERE c.draft_id=d.id AND c.authority_generation=authz.generation AND c.actor_id=actor AND c.admission_generation=gen AND c.version=d.version) INTO done;
  RETURN jsonb_build_object('kind',CASE WHEN done THEN 'confirmed' ELSE 'pending' END,'version',d.version,'totalMinor',d.total_minor::text,'scope',d.scope,'reviewBinding',binding);
END $fn$;
REVOKE ALL ON FUNCTION eventnexus_billing_private.working_quote_snapshot(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Current actor -> owner authority -> working gate -> read/write gates
-- -> project -> lead. Owner epoch locked until the operation commits.
CREATE FUNCTION eventnexus_billing_private.lock_working_owner(actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE epoch uuid;
BEGIN
  PERFORM 1 FROM public.profiles WHERE id=actor AND role='admin' FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','forbidden'); END IF;
  SELECT generation INTO epoch FROM eventnexus_billing_private.quote_owner_authority WHERE singleton AND enabled AND actor_id=actor FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','forbidden'); END IF;
  PERFORM 1 FROM eventnexus_billing_private.quote_working_activation WHERE singleton AND enabled FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  RETURN jsonb_build_object('kind','ok','epoch',epoch);
END $fn$;
REVOKE ALL ON FUNCTION eventnexus_billing_private.lock_working_owner(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION eventnexus_billing_private.lock_working_quote(actor uuid,project uuid,lead uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE owner_lock jsonb; binding jsonb;
BEGIN
  owner_lock:=eventnexus_billing_private.lock_working_owner(actor);
  IF owner_lock->>'kind'<>'ok' THEN RETURN owner_lock; END IF;
  binding:=eventnexus_billing_private.lock_quote_binding_internal(actor,project,lead,true);
  IF binding->>'kind'<>'ok' THEN RETURN binding; END IF;
  PERFORM 1 FROM eventnexus_billing_private.quote_working_admissions wa WHERE wa.project_id=project AND wa.lead_id=lead
    AND wa.generation=(binding->>'generation')::uuid AND wa.authority_generation=(owner_lock->>'epoch')::uuid AND wa.actor_id=actor FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  -- Immutable marker rows locked against operator changes; project lock
  -- protects all application writes and confirmations.
  PERFORM org.draft_id FROM eventnexus_billing_private.quote_working_origins org WHERE org.project_id=project ORDER BY org.version FOR SHARE;
  RETURN binding||jsonb_build_object('epoch',owner_lock->>'epoch');
END $fn$;
REVOKE ALL ON FUNCTION eventnexus_billing_private.lock_working_quote(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION eventnexus_billing_private.admit_working_quote(actor uuid,project uuid,lead uuid,admission_binding text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE owner_lock jsonb; actual_lead uuid; snapshot jsonb; gen uuid; epoch uuid;
BEGIN
  owner_lock:=eventnexus_billing_private.lock_working_owner(actor);
  IF owner_lock->>'kind'<>'ok' THEN RETURN owner_lock; END IF;
  epoch:=(owner_lock->>'epoch')::uuid;
  IF admission_binding IS NULL OR admission_binding !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('kind','invalid'); END IF;
  PERFORM 1 FROM eventnexus_billing_private.quote_read_activation WHERE singleton AND enabled FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  PERFORM 1 FROM eventnexus_billing_private.quote_write_activation WHERE singleton AND enabled FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  SELECT lead_id INTO actual_lead FROM public.projects WHERE id=project FOR UPDATE;
  IF NOT FOUND OR actual_lead IS DISTINCT FROM lead THEN RETURN jsonb_build_object('kind','stale'); END IF;
  PERFORM 1 FROM public.project_leads WHERE id=lead FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','stale'); END IF;
  snapshot:=eventnexus_billing_private.working_quote_snapshot(actor,project,lead);
  IF admission_binding<>encode(sha256(convert_to(concat_ws('|','work-admission-v1',actor,epoch,project,lead),'UTF8')),'hex')
    THEN RETURN jsonb_build_object('kind','stale'); END IF;
  -- Narrow exact lost-reply recovery only, not blanket existing admission.
  IF snapshot->>'kind'='empty' AND NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_write_pending WHERE project_id=project OR lead_id=lead)
    THEN RETURN jsonb_build_object('kind','admitted'); END IF;
  IF snapshot->>'kind'<>'eligible' OR snapshot->>'admissionBinding' IS DISTINCT FROM admission_binding
    THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  gen:=gen_random_uuid();
  INSERT INTO eventnexus_billing_private.quote_read_admission(project_id,lead_id,generation,state,owner_working) VALUES(project,lead,gen,'open',true);
  INSERT INTO eventnexus_billing_private.quote_working_admissions(project_id,lead_id,generation,authority_generation,actor_id) VALUES(project,lead,gen,epoch,actor);
  RETURN jsonb_build_object('kind','admitted');
END $fn$;
REVOKE ALL ON FUNCTION eventnexus_billing_private.admit_working_quote(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION eventnexus_billing_private.admit_working_quote(uuid,uuid,uuid,text) TO service_role;
CREATE FUNCTION eventnexus_billing_private.mint_working_quote_intent(
  actor uuid, project uuid, lead uuid, expected integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE binding jsonb; gen uuid; v integer; at_time timestamptz; pending eventnexus_billing_private.quote_write_pending%ROWTYPE; minted uuid;
BEGIN
  binding:=eventnexus_billing_private.lock_working_quote(actor,project,lead);
  IF binding->>'kind'<>'ok' THEN RETURN jsonb_build_object('kind',binding->>'kind'); END IF;
  gen:=(binding->>'generation')::uuid;
  IF expected IS NULL OR expected NOT BETWEEN 0 AND 9999 THEN RETURN jsonb_build_object('kind','invalid'); END IF;
  IF eventnexus_billing_private.working_quote_snapshot(actor,project,lead)->>'kind' NOT IN ('empty','confirmed')
    THEN RETURN jsonb_build_object('kind','held'); END IF;
  SELECT coalesce(max(version),0) INTO v FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=project;
  IF v<>expected THEN RETURN jsonb_build_object('kind','stale'); END IF;
  SELECT * INTO pending FROM eventnexus_billing_private.quote_write_pending WHERE project_id=project FOR UPDATE;
  at_time:=clock_timestamp();
  IF FOUND THEN
    IF pending.generation=gen AND pending.lead_id=lead AND pending.expected_version=expected AND pending.expires_at>at_time THEN
      IF pending.actor_id=actor THEN RETURN jsonb_build_object('kind','minted','token',pending.token); END IF;
      RETURN jsonb_build_object('kind','busy');
    END IF;
    -- One technical slot per exact project, only invalidated/expired binding.
    -- No sweeping personal data or legal retention decision.
    DELETE FROM eventnexus_billing_private.quote_write_pending WHERE project_id=project AND token=pending.token;
  END IF;
  INSERT INTO eventnexus_billing_private.quote_write_pending(project_id,lead_id,generation,actor_id,expected_version,expires_at)
    VALUES(project,lead,gen,actor,expected,at_time+interval '5 minutes') RETURNING token INTO minted;
  RETURN jsonb_build_object('kind','minted','token',minted);
END $fn$;
REVOKE ALL ON FUNCTION eventnexus_billing_private.mint_working_quote_intent(uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION eventnexus_billing_private.mint_working_quote_intent(uuid,uuid,uuid,integer) TO service_role;
CREATE FUNCTION eventnexus_billing_private.save_working_quote_draft(
  actor uuid, project uuid, lead uuid, token_id uuid, expected integer, amount bigint, body text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE binding jsonb; gen uuid; v integer; at_time timestamptz;
  pending eventnexus_billing_private.quote_write_pending%ROWTYPE;
  d eventnexus_billing_private.project_quote_drafts%ROWTYPE;
  att eventnexus_billing_private.quote_read_attestation%ROWTYPE;
BEGIN
  binding:=eventnexus_billing_private.lock_working_quote(actor,project,lead);
  IF binding->>'kind'<>'ok' THEN RETURN jsonb_build_object('kind',binding->>'kind'); END IF;
  gen:=(binding->>'generation')::uuid;
  IF token_id IS NULL OR expected IS NULL OR expected NOT BETWEEN 0 AND 9999
    OR amount IS NULL OR amount NOT BETWEEN 1 AND 999999999999
    OR body IS NULL OR char_length(body)>4000 OR body !~ '[^[:space:]]'
  THEN RETURN jsonb_build_object('kind','invalid'); END IF;
  SELECT * INTO d FROM eventnexus_billing_private.project_quote_drafts WHERE id=token_id;
  IF FOUND THEN
    IF d.project_id<>project OR d.lead_id<>lead OR d.recorded_by<>actor OR d.version<>expected+1
    THEN RETURN jsonb_build_object('kind','stale'); END IF;
    SELECT * INTO att FROM eventnexus_billing_private.quote_read_attestation WHERE draft_id=token_id;
    IF NOT FOUND OR att.generation IS DISTINCT FROM gen OR att.intent_expires_at IS NULL
      OR att.intent_expires_at<=clock_timestamp()
    THEN RETURN jsonb_build_object('kind','stale'); END IF;
    IF eventnexus_billing_private.working_quote_snapshot(actor,project,lead)->>'kind' NOT IN ('pending','confirmed')
      THEN RETURN jsonb_build_object('kind','held'); END IF;
    IF d.total_minor<>amount OR d.scope<>body THEN RETURN jsonb_build_object('kind','conflict'); END IF;
    RETURN jsonb_build_object('kind','saved','version',d.version);
  END IF;
  IF eventnexus_billing_private.working_quote_snapshot(actor,project,lead)->>'kind' NOT IN ('empty','confirmed')
    THEN RETURN jsonb_build_object('kind','held'); END IF;
  SELECT coalesce(max(version),0) INTO v FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=project;
  IF v<>expected THEN RETURN jsonb_build_object('kind','stale'); END IF;
  SELECT * INTO pending FROM eventnexus_billing_private.quote_write_pending WHERE project_id=project FOR UPDATE;
  at_time:=clock_timestamp();
  IF NOT FOUND OR pending.token IS DISTINCT FROM token_id OR pending.actor_id IS DISTINCT FROM actor
    OR pending.lead_id IS DISTINCT FROM lead OR pending.generation IS DISTINCT FROM gen
    OR pending.expected_version IS DISTINCT FROM expected OR pending.expires_at<=at_time
  THEN RETURN jsonb_build_object('kind','stale'); END IF;
  INSERT INTO eventnexus_billing_private.project_quote_drafts
    (id,project_id,lead_id,version,currency,total_minor,scope,recorded_by,recorded_at)
  VALUES(token_id,project,lead,v+1,'EUR',amount,body,actor,at_time)
  ON CONFLICT(id) DO NOTHING;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','stale'); END IF;
  INSERT INTO eventnexus_billing_private.quote_read_attestation
    (draft_id,project_id,lead_id,generation,actor_id,expected_version,disposition,intent_expires_at)
  VALUES(token_id,project,lead,gen,actor,expected,'unknown',pending.expires_at);
  INSERT INTO eventnexus_billing_private.quote_working_origins(draft_id,project_id,lead_id,generation,authority_generation,actor_id,version)
    VALUES(token_id,project,lead,gen,(binding->>'epoch')::uuid,actor,v+1);
  DELETE FROM eventnexus_billing_private.quote_write_pending WHERE project_id=project AND token=token_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing consumed quote capability'; END IF;
  RETURN jsonb_build_object('kind','saved','version',v+1);
END $fn$;
REVOKE ALL ON FUNCTION eventnexus_billing_private.save_working_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION eventnexus_billing_private.save_working_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text) TO service_role;
CREATE FUNCTION eventnexus_billing_private.confirm_working_quote_draft(
  actor uuid,project uuid,lead uuid,expected integer,review_binding text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE authz eventnexus_billing_private.quote_owner_authority%ROWTYPE;
  locked jsonb; snapshot jsonb; gen uuid; selected_draft uuid;
BEGIN
  -- Actor -> owner authority -> existing writer lock order. No other write
  -- path acquires owner authority after project/draft locks.
  PERFORM 1 FROM public.profiles WHERE id=actor AND role='admin' FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','forbidden'); END IF;
  SELECT * INTO authz FROM eventnexus_billing_private.quote_owner_authority WHERE singleton AND enabled AND actor_id=actor FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','forbidden'); END IF;
  IF expected IS NULL OR expected NOT BETWEEN 1 AND 10000 OR review_binding IS NULL OR review_binding !~ '^[0-9a-f]{64}$'
    THEN RETURN jsonb_build_object('kind','invalid'); END IF;
  locked:=eventnexus_billing_private.lock_working_quote(actor,project,lead);
  IF locked->>'kind'<>'ok' THEN RETURN jsonb_build_object('kind',locked->>'kind'); END IF;
  gen:=(locked->>'generation')::uuid;
  snapshot:=eventnexus_billing_private.working_quote_snapshot(actor,project,lead);
  IF snapshot->>'kind' NOT IN ('pending','confirmed') THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  IF (snapshot->>'version')::integer IS DISTINCT FROM expected OR snapshot->>'reviewBinding' IS DISTINCT FROM review_binding
    THEN RETURN jsonb_build_object('kind','stale'); END IF;
  SELECT id INTO selected_draft FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=project AND lead_id=lead AND version=expected;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','stale'); END IF;
  -- Single append-only event; exact retry never adds a second event. No
  -- classification, hold, writer/read gate or payment mutation.
  INSERT INTO eventnexus_billing_private.quote_owner_confirmations(draft_id,authority_generation,actor_id,admission_generation,version)
    VALUES(selected_draft,authz.generation,actor,gen,expected)
    ON CONFLICT(draft_id,authority_generation) DO NOTHING;
  -- Recheck exact event even for a replay; no trusting a conflicting audit row.
  IF NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_owner_confirmations c
      WHERE c.draft_id=selected_draft AND c.authority_generation=authz.generation AND c.actor_id=actor
        AND c.admission_generation=gen AND c.version=expected)
    THEN RETURN jsonb_build_object('kind','stale'); END IF;
  RETURN jsonb_build_object('kind','confirmed','version',expected);
END $fn$;
REVOKE ALL ON FUNCTION eventnexus_billing_private.confirm_working_quote_draft(uuid,uuid,uuid,integer,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION eventnexus_billing_private.confirm_working_quote_draft(uuid,uuid,uuid,integer,text) TO service_role;

CREATE FUNCTION eventnexus_billing_private.read_working_quote(actor uuid,project uuid,lead uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $fn$
  SELECT eventnexus_billing_private.working_quote_snapshot(actor,project,lead)
$fn$;
REVOKE ALL ON FUNCTION eventnexus_billing_private.read_working_quote(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION eventnexus_billing_private.read_working_quote(uuid,uuid,uuid) TO service_role;
CREATE FUNCTION public.read_working_quote(p_actor_id uuid,p_project_id uuid,p_expected_lead_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT eventnexus_billing_private.read_working_quote(p_actor_id,p_project_id,p_expected_lead_id)
$fn$;
REVOKE ALL ON FUNCTION public.read_working_quote(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_working_quote(uuid,uuid,uuid) TO service_role;
CREATE FUNCTION public.admit_working_quote(p_actor_id uuid,p_project_id uuid,p_expected_lead_id uuid,p_admission_binding text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $fn$
  SELECT eventnexus_billing_private.admit_working_quote(p_actor_id,p_project_id,p_expected_lead_id,p_admission_binding)
$fn$;
REVOKE ALL ON FUNCTION public.admit_working_quote(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admit_working_quote(uuid,uuid,uuid,text) TO service_role;
CREATE FUNCTION public.mint_working_quote_intent(p_actor_id uuid,p_project_id uuid,p_expected_lead_id uuid,p_expected_version integer)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $fn$
  SELECT eventnexus_billing_private.mint_working_quote_intent(p_actor_id,p_project_id,p_expected_lead_id,p_expected_version)
$fn$;
REVOKE ALL ON FUNCTION public.mint_working_quote_intent(uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mint_working_quote_intent(uuid,uuid,uuid,integer) TO service_role;
CREATE FUNCTION public.save_working_quote_draft(p_actor_id uuid,p_project_id uuid,p_expected_lead_id uuid,p_token uuid,p_expected_version integer,p_total_minor bigint,p_scope text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $fn$
  SELECT eventnexus_billing_private.save_working_quote_draft(p_actor_id,p_project_id,p_expected_lead_id,p_token,p_expected_version,p_total_minor,p_scope)
$fn$;
REVOKE ALL ON FUNCTION public.save_working_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.save_working_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text) TO service_role;
CREATE FUNCTION public.confirm_working_quote_draft(p_actor_id uuid,p_project_id uuid,p_expected_lead_id uuid,p_expected_version integer,p_review_binding text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $fn$
  SELECT eventnexus_billing_private.confirm_working_quote_draft(p_actor_id,p_project_id,p_expected_lead_id,p_expected_version,p_review_binding)
$fn$;
REVOKE ALL ON FUNCTION public.confirm_working_quote_draft(uuid,uuid,uuid,integer,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.confirm_working_quote_draft(uuid,uuid,uuid,integer,text) TO service_role;
COMMIT;
