BEGIN;
-- PAY-001: disabled durable read boundary only. No draft authorizer, writer,
-- purge, issue/accept operation, retention duration or historical backfill.
CREATE TABLE eventnexus_billing_private.quote_read_activation (
  singleton boolean PRIMARY KEY CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false
);
INSERT INTO eventnexus_billing_private.quote_read_activation(singleton) VALUES(true);
CREATE TABLE eventnexus_billing_private.quote_read_admission (
  project_id uuid PRIMARY KEY REFERENCES public.projects(id) ON DELETE CASCADE,
  lead_id uuid REFERENCES public.project_leads(id) ON DELETE CASCADE,
  generation uuid NOT NULL UNIQUE,
  state text NOT NULL CHECK(state IN ('open','restricted','closed')),
  CHECK((state='closed') = (lead_id IS NULL))
);
-- A future separately authorized generation-fenced writer must establish the
-- immutable exact draft binding transactionally. No write grant or function
-- that can create an attestation; missing classification never implies safe.
CREATE TABLE eventnexus_billing_private.quote_read_attestation (
  draft_id uuid PRIMARY KEY REFERENCES eventnexus_billing_private.project_quote_drafts(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  lead_id uuid NOT NULL,
  generation uuid NOT NULL,
  actor_id uuid NOT NULL,
  expected_version integer NOT NULL CHECK(expected_version BETWEEN 0 AND 9999),
  disposition text NOT NULL DEFAULT 'unknown' CHECK(disposition IN ('internal_unissued_unaccepted','unknown','externally_disclosed','accepted','issued')),
  hold_reason text CHECK(hold_reason IN ('legal_claim','statutory_evidence','pending_review')),
  review_due_at timestamptz,
  CHECK((hold_reason IS NULL) = (review_due_at IS NULL)),
  CHECK(review_due_at IS NULL OR isfinite(review_due_at))
);
ALTER TABLE eventnexus_billing_private.quote_read_activation ENABLE ROW LEVEL SECURITY;
ALTER TABLE eventnexus_billing_private.quote_read_admission ENABLE ROW LEVEL SECURITY;
ALTER TABLE eventnexus_billing_private.quote_read_attestation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON eventnexus_billing_private.quote_read_activation,
  eventnexus_billing_private.quote_read_admission,eventnexus_billing_private.quote_read_attestation
  FROM PUBLIC,anon,authenticated,service_role;

-- A stable single statement snapshot. Existing page's exact lead is a
-- coherence guard, never authority: independently derive current association
-- and generation. An authorization preceding a concurrent commit is not
-- retrospectively revoked. Never return raw draft, identity or older scope.
CREATE FUNCTION eventnexus_billing_private.read_project_quote_drafts(
  p_actor_id uuid,p_project_id uuid,p_expected_lead_id uuid
) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $fn$
  WITH actor_ok AS MATERIALIZED (
    SELECT 1 FROM public.profiles WHERE id=p_actor_id AND role='admin'
  ), binding AS MATERIALIZED (
    SELECT p.id,p.lead_id,a.generation
    FROM public.projects p
    JOIN public.project_leads l ON l.id=p.lead_id
    JOIN eventnexus_billing_private.quote_read_admission a ON a.project_id=p.id AND a.lead_id=l.id
    WHERE p.id=p_project_id AND p.lead_id=p_expected_lead_id AND a.state='open'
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
REVOKE ALL ON FUNCTION eventnexus_billing_private.read_project_quote_drafts(uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION eventnexus_billing_private.read_project_quote_drafts(uuid,uuid,uuid) TO service_role;
CREATE FUNCTION public.read_project_quote_drafts(p_actor_id uuid,p_project_id uuid,p_expected_lead_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $fn$
  SELECT eventnexus_billing_private.read_project_quote_drafts(p_actor_id,p_project_id,p_expected_lead_id)
$fn$;
REVOKE ALL ON FUNCTION public.read_project_quote_drafts(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_project_quote_drafts(uuid,uuid,uuid) TO service_role;
COMMIT;
