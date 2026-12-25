-- Disposable proof only, installed by the uniquely named #117 database runner.
-- One statement snapshot: derive current lead/generation in the database, never
-- accept them from a caller. Every historical row must be within that binding.
CREATE FUNCTION eventnexus_purge_proof.read_draft_projection(actor uuid, project uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $fn$
  WITH actor_ok AS MATERIALIZED (
    SELECT 1 FROM public.profiles WHERE id=actor AND role='admin'
  ), binding AS MATERIALIZED (
    SELECT p.id,p.lead_id,a.generation,a.state
    FROM public.projects p
    JOIN public.project_leads l ON l.id=p.lead_id
    JOIN eventnexus_purge_proof.admission a ON a.project_id=p.id AND a.lead_id=l.id
    WHERE p.id=project AND a.state='open' AND EXISTS (SELECT 1 FROM actor_ok)
  ), bad AS (
    SELECT 1 FROM binding b
    JOIN eventnexus_billing_private.project_quote_drafts d
      ON d.project_id=b.id OR d.lead_id=b.lead_id
    LEFT JOIN eventnexus_purge_proof.intent i ON i.id=d.id
    LEFT JOIN eventnexus_purge_proof.classification c ON c.draft_id=d.id
    WHERE d.project_id<>b.id OR d.lead_id<>b.lead_id
      OR i.project_id IS DISTINCT FROM b.id OR i.lead_id IS DISTINCT FROM b.lead_id
      OR i.generation IS DISTINCT FROM b.generation
      OR i.actor_id IS DISTINCT FROM d.recorded_by
      OR i.expected_version IS DISTINCT FROM d.version-1
      OR c.disposition IS DISTINCT FROM 'internal_unissued_unaccepted'
      OR c.hold_reason IS NOT NULL
      OR NOT isfinite(d.recorded_at)
  ), bounded AS MATERIALIZED (
    SELECT d.version,d.total_minor,d.scope,d.recorded_at
    FROM binding b JOIN eventnexus_billing_private.project_quote_drafts d
      ON d.project_id=b.id AND d.lead_id=b.lead_id
    WHERE NOT EXISTS (SELECT 1 FROM bad)
    ORDER BY d.version DESC LIMIT 11
  )
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM actor_ok) THEN jsonb_build_object('kind','forbidden')
    WHEN NOT EXISTS (SELECT 1 FROM public.projects WHERE id=project) THEN jsonb_build_object('kind','not_found')
    WHEN NOT EXISTS (SELECT 1 FROM binding) OR EXISTS (SELECT 1 FROM bad) THEN jsonb_build_object('kind','unavailable')
    ELSE jsonb_build_object(
      'kind','ok',
      'history',coalesce((SELECT jsonb_agg(jsonb_build_object(
        'version',r.version,'totalMinor',r.total_minor::text,
        'recordedAt',to_char(r.recorded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      ) ORDER BY r.version DESC) FROM
        (SELECT version,total_minor,recorded_at FROM bounded ORDER BY version DESC LIMIT 10) r),'[]'::jsonb),
      'hasMore',(SELECT count(*)>10 FROM bounded),
      'latestScope',(SELECT scope FROM bounded ORDER BY version DESC LIMIT 1))
    END
$fn$;
REVOKE ALL ON FUNCTION eventnexus_purge_proof.read_draft_projection(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION eventnexus_purge_proof.read_draft_projection(uuid,uuid) TO service_role;
