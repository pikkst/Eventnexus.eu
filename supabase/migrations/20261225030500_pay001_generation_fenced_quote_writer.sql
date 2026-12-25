BEGIN;
-- PAY-001: generation-fenced internal draft writer, disabled independently
-- of the existing read gate. No authorizer, historical backfill, issuance,
-- legal retention duration or scheduling. Five minutes is a capability TTL.
CREATE TABLE eventnexus_billing_private.quote_write_activation (
  singleton boolean PRIMARY KEY CHECK(singleton),
  enabled boolean NOT NULL DEFAULT false
);
INSERT INTO eventnexus_billing_private.quote_write_activation(singleton) VALUES(true);
CREATE TABLE eventnexus_billing_private.quote_write_pending (
  project_id uuid PRIMARY KEY REFERENCES public.projects(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL REFERENCES public.project_leads(id) ON DELETE CASCADE,
  generation uuid NOT NULL,
  actor_id uuid NOT NULL,
  token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  expected_version integer NOT NULL CHECK(expected_version BETWEEN 0 AND 9999),
  expires_at timestamptz NOT NULL CHECK(isfinite(expires_at))
);
CREATE INDEX quote_write_pending_lead_idx ON eventnexus_billing_private.quote_write_pending(lead_id);
ALTER TABLE eventnexus_billing_private.quote_write_activation ENABLE ROW LEVEL SECURITY;
ALTER TABLE eventnexus_billing_private.quote_write_pending ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON eventnexus_billing_private.quote_write_activation,eventnexus_billing_private.quote_write_pending
  FROM PUBLIC,anon,authenticated,service_role;
-- Exact replay evidence follows the draft's lifetime. Existing rows get NULL:
-- never infer that historical or externally disclosed material was minted.
ALTER TABLE eventnexus_billing_private.quote_read_attestation ADD COLUMN intent_expires_at timestamptz
  CHECK(intent_expires_at IS NULL OR isfinite(intent_expires_at));

-- Revoke both original service-role raw UUID entry points, not merely hide a
-- caller-side route. Existing functions remain owner-only historical artifacts.
REVOKE ALL ON FUNCTION public.record_project_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eventnexus_billing_private.record_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)
  FROM PUBLIC,anon,authenticated,service_role;

-- Lock order: current actor -> read/write gate -> project -> lead -> admission
-- -> draft and attestation rows -> the one pending slot. Future controlled
-- case/hold/classification/purge operations must use compatible lock order.
CREATE FUNCTION eventnexus_billing_private.lock_quote_write_binding(
  actor uuid, project uuid, lead uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE actual_lead uuid; gen uuid;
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
  SELECT generation INTO gen FROM eventnexus_billing_private.quote_read_admission
    WHERE project_id=project AND lead_id=lead AND state='open' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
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
REVOKE ALL ON FUNCTION eventnexus_billing_private.lock_quote_write_binding(uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;

-- For a NEW draft, every prior version must have exact minted generation
-- evidence and explicit internal/never-disclosed/unaccepted classification.
-- Exact transport replay is not a new draft and may recover unknown attested
-- rows, but never a held/externally disclosed/issued/ambiguous history.
CREATE FUNCTION eventnexus_billing_private.quote_write_history_ready(
  project uuid, lead uuid, gen uuid, replay boolean
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT NOT EXISTS(
    SELECT 1 FROM eventnexus_billing_private.project_quote_drafts d
    LEFT JOIN eventnexus_billing_private.quote_read_attestation a ON a.draft_id=d.id
    WHERE (d.project_id=project OR d.lead_id=lead)
      AND (d.project_id<>project OR d.lead_id<>lead
        OR a.project_id IS DISTINCT FROM project OR a.lead_id IS DISTINCT FROM lead
        OR a.generation IS DISTINCT FROM gen OR a.actor_id IS DISTINCT FROM d.recorded_by
        OR a.expected_version IS DISTINCT FROM d.version-1
        OR a.intent_expires_at IS NULL OR NOT isfinite(d.recorded_at)
        OR d.recorded_at>=a.intent_expires_at OR a.hold_reason IS NOT NULL
        OR a.disposition IS DISTINCT FROM 'internal_unissued_unaccepted'
          AND (NOT replay OR a.disposition IS DISTINCT FROM 'unknown')
      ))
    AND (SELECT count(*)=coalesce(max(version),0) FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=project)
$fn$;
REVOKE ALL ON FUNCTION eventnexus_billing_private.quote_write_history_ready(uuid,uuid,uuid,boolean)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION eventnexus_billing_private.mint_quote_draft_intent(
  actor uuid, project uuid, lead uuid, expected integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE binding jsonb; gen uuid; v integer; at_time timestamptz; pending eventnexus_billing_private.quote_write_pending%ROWTYPE; minted uuid;
BEGIN
  binding:=eventnexus_billing_private.lock_quote_write_binding(actor,project,lead);
  IF binding->>'kind'<>'ok' THEN RETURN jsonb_build_object('kind',binding->>'kind'); END IF;
  gen:=(binding->>'generation')::uuid;
  IF expected IS NULL OR expected NOT BETWEEN 0 AND 9999 THEN RETURN jsonb_build_object('kind','invalid'); END IF;
  IF NOT eventnexus_billing_private.quote_write_history_ready(project,lead,gen,false)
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
REVOKE ALL ON FUNCTION eventnexus_billing_private.mint_quote_draft_intent(uuid,uuid,uuid,integer)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION eventnexus_billing_private.mint_quote_draft_intent(uuid,uuid,uuid,integer) TO service_role;

CREATE FUNCTION eventnexus_billing_private.save_fenced_quote_draft(
  actor uuid, project uuid, lead uuid, token_id uuid, expected integer, amount bigint, body text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE binding jsonb; gen uuid; v integer; at_time timestamptz;
  pending eventnexus_billing_private.quote_write_pending%ROWTYPE;
  d eventnexus_billing_private.project_quote_drafts%ROWTYPE;
  att eventnexus_billing_private.quote_read_attestation%ROWTYPE;
BEGIN
  binding:=eventnexus_billing_private.lock_quote_write_binding(actor,project,lead);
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
    IF NOT eventnexus_billing_private.quote_write_history_ready(project,lead,gen,true)
      THEN RETURN jsonb_build_object('kind','held'); END IF;
    IF d.total_minor<>amount OR d.scope<>body THEN RETURN jsonb_build_object('kind','conflict'); END IF;
    RETURN jsonb_build_object('kind','saved','version',d.version);
  END IF;
  IF NOT eventnexus_billing_private.quote_write_history_ready(project,lead,gen,false)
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
  DELETE FROM eventnexus_billing_private.quote_write_pending WHERE project_id=project AND token=token_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing consumed quote capability'; END IF;
  RETURN jsonb_build_object('kind','saved','version',v+1);
END $fn$;
REVOKE ALL ON FUNCTION eventnexus_billing_private.save_fenced_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION eventnexus_billing_private.save_fenced_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text) TO service_role;

-- Only the existing verified server actor may call these public invoker RPCs.
-- No caller-supplied generation or mint token; no public/private owner grants.
CREATE FUNCTION public.mint_project_quote_draft_intent(p_actor_id uuid,p_project_id uuid,p_expected_lead_id uuid,p_expected_version integer)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $fn$
  SELECT eventnexus_billing_private.mint_quote_draft_intent(p_actor_id,p_project_id,p_expected_lead_id,p_expected_version)
$fn$;
CREATE FUNCTION public.save_fenced_project_quote_draft(p_actor_id uuid,p_project_id uuid,p_expected_lead_id uuid,p_token uuid,p_expected_version integer,p_total_minor bigint,p_scope text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $fn$
  SELECT eventnexus_billing_private.save_fenced_quote_draft(p_actor_id,p_project_id,p_expected_lead_id,p_token,p_expected_version,p_total_minor,p_scope)
$fn$;
REVOKE ALL ON FUNCTION public.mint_project_quote_draft_intent(uuid,uuid,uuid,integer),
  public.save_fenced_project_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mint_project_quote_draft_intent(uuid,uuid,uuid,integer),
  public.save_fenced_project_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text) TO service_role;
COMMIT;
