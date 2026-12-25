BEGIN;
-- PAY-001: separately provisioned owner may acknowledge exact commercial
-- content of an internal minted draft. This is NOT a classification, issue,
-- acceptance, hold release, deletion authorization or accounting evidence.
CREATE TABLE eventnexus_billing_private.quote_owner_authority (
  singleton boolean PRIMARY KEY CHECK(singleton),
  enabled boolean NOT NULL DEFAULT false,
  actor_id uuid,
  generation uuid NOT NULL DEFAULT gen_random_uuid(),
  CHECK(NOT enabled OR actor_id IS NOT NULL)
);
INSERT INTO eventnexus_billing_private.quote_owner_authority(singleton) VALUES(true);
CREATE FUNCTION eventnexus_billing_private.rotate_quote_owner_authority()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
BEGIN
  -- Rotate on every operator change, even disable/re-enable same identity.
  NEW.generation:=gen_random_uuid();
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION eventnexus_billing_private.rotate_quote_owner_authority() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER quote_owner_authority_rotate BEFORE UPDATE ON eventnexus_billing_private.quote_owner_authority
FOR EACH ROW EXECUTE FUNCTION eventnexus_billing_private.rotate_quote_owner_authority();

-- Commercial acknowledgement metadata follows the unissued draft's lifecycle.
-- No scope/amount/customer copy, no new lead FK blocker, no actual purge path.
-- Any future deletion policy must explicitly include audit/backup lifetimes.
CREATE TABLE eventnexus_billing_private.quote_owner_confirmations (
  draft_id uuid REFERENCES eventnexus_billing_private.project_quote_drafts(id) ON DELETE CASCADE,
  authority_generation uuid NOT NULL,
  actor_id uuid NOT NULL,
  admission_generation uuid NOT NULL,
  version integer NOT NULL CHECK(version BETWEEN 1 AND 10000),
  confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(confirmed_at)),
  PRIMARY KEY(draft_id,authority_generation)
);
ALTER TABLE eventnexus_billing_private.quote_owner_authority ENABLE ROW LEVEL SECURITY;
ALTER TABLE eventnexus_billing_private.quote_owner_confirmations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON eventnexus_billing_private.quote_owner_authority,eventnexus_billing_private.quote_owner_confirmations
FROM PUBLIC,anon,authenticated,service_role;

-- Exact latest immutable draft only. Prior history must be certified by the
-- separate existing retention contract; newest may be unknown solely for
-- commercial acknowledgement. A hold or external/issued state denies even
-- owner read. No raw draft ID (also a legacy writer-intent token), actor or
-- generation exposed. The digest ties the reviewed snapshot to the owner
-- authority epoch, admission generation, immutable draft and current disposition.
CREATE FUNCTION eventnexus_billing_private.owner_quote_confirmation_snapshot(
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
REVOKE ALL ON FUNCTION eventnexus_billing_private.owner_quote_confirmation_snapshot(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION eventnexus_billing_private.read_owner_quote_confirmation(actor uuid,project uuid,lead uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $fn$
  SELECT eventnexus_billing_private.owner_quote_confirmation_snapshot(actor,project,lead)
$fn$;
REVOKE ALL ON FUNCTION eventnexus_billing_private.read_owner_quote_confirmation(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION eventnexus_billing_private.read_owner_quote_confirmation(uuid,uuid,uuid) TO service_role;
CREATE FUNCTION public.read_owner_quote_confirmation(p_actor_id uuid,p_project_id uuid,p_expected_lead_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT eventnexus_billing_private.read_owner_quote_confirmation(p_actor_id,p_project_id,p_expected_lead_id)
$fn$;
REVOKE ALL ON FUNCTION public.read_owner_quote_confirmation(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_owner_quote_confirmation(uuid,uuid,uuid) TO service_role;

CREATE FUNCTION eventnexus_billing_private.confirm_owner_quote_draft(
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
  locked:=eventnexus_billing_private.lock_quote_write_binding(actor,project,lead);
  IF locked->>'kind'<>'ok' THEN RETURN jsonb_build_object('kind',locked->>'kind'); END IF;
  gen:=(locked->>'generation')::uuid;
  snapshot:=eventnexus_billing_private.owner_quote_confirmation_snapshot(actor,project,lead);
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
REVOKE ALL ON FUNCTION eventnexus_billing_private.confirm_owner_quote_draft(uuid,uuid,uuid,integer,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION eventnexus_billing_private.confirm_owner_quote_draft(uuid,uuid,uuid,integer,text) TO service_role;
CREATE FUNCTION public.confirm_owner_quote_draft(p_actor_id uuid,p_project_id uuid,p_expected_lead_id uuid,p_expected_version integer,p_review_binding text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $fn$
  SELECT eventnexus_billing_private.confirm_owner_quote_draft(p_actor_id,p_project_id,p_expected_lead_id,p_expected_version,p_review_binding)
$fn$;
REVOKE ALL ON FUNCTION public.confirm_owner_quote_draft(uuid,uuid,uuid,integer,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.confirm_owner_quote_draft(uuid,uuid,uuid,integer,text) TO service_role;
COMMIT;
