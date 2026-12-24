BEGIN;

-- PAY-001: immutable internal drafts only. No acceptance, issuance, debt or payment path.
CREATE SCHEMA eventnexus_billing_private;
REVOKE ALL ON SCHEMA eventnexus_billing_private FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA eventnexus_billing_private TO service_role;

CREATE TABLE eventnexus_billing_private.project_quote_drafts (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  lead_id uuid NOT NULL REFERENCES public.project_leads(id) ON DELETE RESTRICT,
  version integer NOT NULL CHECK (version BETWEEN 1 AND 10000),
  currency text NOT NULL CHECK (currency = 'EUR'),
  total_minor bigint NOT NULL CHECK (total_minor BETWEEN 1 AND 999999999999),
  scope text NOT NULL CHECK (char_length(scope) BETWEEN 1 AND 4000 AND scope ~ '[^[:space:]]'),
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, version)
);
ALTER TABLE eventnexus_billing_private.project_quote_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON eventnexus_billing_private.project_quote_drafts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON eventnexus_billing_private.project_quote_drafts TO service_role;

-- The existing authenticated server boundary supplies the actor ID. The private
-- privileged writer is callable only by service_role and rechecks the live admin
-- role. No direct service-role DML grants; no API-exposed definer function.
CREATE FUNCTION eventnexus_billing_private.record_quote_draft(
  p_project_id uuid, p_lead_id uuid, p_intent_id uuid, p_actor_id uuid,
  p_expected_version integer, p_total_minor bigint, p_scope text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_lead uuid;
  v_version integer;
  v_existing eventnexus_billing_private.project_quote_drafts%ROWTYPE;
BEGIN
  -- Hold the verified actor row until the transaction finishes.
  PERFORM 1 FROM public.profiles WHERE id=p_actor_id AND role='admin' FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','forbidden'); END IF;
  IF p_project_id IS NULL OR p_lead_id IS NULL OR p_intent_id IS NULL
    OR p_expected_version IS NULL OR p_expected_version NOT BETWEEN 0 AND 9999
    OR p_total_minor IS NULL OR p_total_minor NOT BETWEEN 1 AND 999999999999
    OR p_scope IS NULL OR char_length(p_scope)>4000 OR p_scope !~ '[^[:space:]]'
  THEN RETURN jsonb_build_object('kind','invalid'); END IF;

  -- Serialize version creation and bind to the current project/inquiry.
  SELECT lead_id INTO v_lead FROM public.projects WHERE id=p_project_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
  IF v_lead IS DISTINCT FROM p_lead_id THEN RETURN jsonb_build_object('kind','stale'); END IF;

  SELECT * INTO v_existing FROM eventnexus_billing_private.project_quote_drafts WHERE id=p_intent_id;
  IF FOUND THEN
    IF v_existing.project_id=p_project_id AND v_existing.lead_id=p_lead_id
      AND v_existing.recorded_by=p_actor_id AND v_existing.version=p_expected_version+1
      AND v_existing.total_minor=p_total_minor AND v_existing.scope=p_scope
    THEN RETURN jsonb_build_object('kind','saved','id',v_existing.id,'version',v_existing.version); END IF;
    RETURN jsonb_build_object('kind','conflict');
  END IF;

  SELECT coalesce(max(version),0) INTO v_version
    FROM eventnexus_billing_private.project_quote_drafts WHERE project_id=p_project_id;
  IF v_version<>p_expected_version THEN RETURN jsonb_build_object('kind','stale'); END IF;

  INSERT INTO eventnexus_billing_private.project_quote_drafts
    (id, project_id, lead_id, version, currency, total_minor, scope, recorded_by)
  VALUES (p_intent_id,p_project_id,p_lead_id,v_version+1,'EUR',p_total_minor,p_scope,p_actor_id)
  ON CONFLICT(id) DO NOTHING;
  -- Cross-project reuse of an intent can race despite distinct project locks.
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','conflict'); END IF;
  RETURN jsonb_build_object('kind','saved','id',p_intent_id,'version',v_version+1);
END $$;
REVOKE ALL ON FUNCTION eventnexus_billing_private.record_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION eventnexus_billing_private.record_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text) TO service_role;

CREATE FUNCTION public.record_project_quote_draft(
  p_project_id uuid, p_lead_id uuid, p_intent_id uuid, p_actor_id uuid,
  p_expected_version integer, p_total_minor bigint, p_scope text
) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$
  SELECT eventnexus_billing_private.record_quote_draft(
    p_project_id,p_lead_id,p_intent_id,p_actor_id,p_expected_version,p_total_minor,p_scope
  );
$$;
REVOKE ALL ON FUNCTION public.record_project_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_project_quote_draft(uuid,uuid,uuid,uuid,integer,bigint,text) TO service_role;
COMMIT;
