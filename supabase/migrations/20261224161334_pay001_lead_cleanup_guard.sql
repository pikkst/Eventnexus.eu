BEGIN;

-- Keep the existing quote-history RESTRICT constraints. This compatibility
-- guard is not a retention policy for quote-linked leads or issued records.
CREATE INDEX idx_project_quote_drafts_lead_id
  ON eventnexus_billing_private.project_quote_drafts(lead_id);

CREATE FUNCTION public.cleanup_expired_project_leads(
  p_cutoff timestamptz, p_limit integer
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_candidate uuid;
  v_project uuid;
  v_current_project uuid;
  v_deleted integer := 0;
  v_count integer;
  v_eligible bigint;
  v_quote_linked bigint;
BEGIN
  IF p_cutoff IS NULL OR NOT isfinite(p_cutoff) OR p_cutoff > now()
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
  THEN RAISE EXCEPTION 'Invalid cleanup parameters' USING ERRCODE = '22023'; END IF;

  -- Exclude already-held drafts before applying the batch limit. One held lead
  -- must not prevent unrelated expired leads from being cleaned up.
  FOR v_candidate IN
    SELECT l.id FROM public.project_leads l
    WHERE l.created_at < p_cutoff
      AND NOT EXISTS (
        SELECT 1 FROM eventnexus_billing_private.project_quote_drafts d
        WHERE d.lead_id = l.id
      )
    ORDER BY l.created_at, l.id
    LIMIT p_limit
  LOOP
    -- Match the writer lock order (project, then lead). Busy rows are left for
    -- a later run instead of waiting on a lock held by a quote/reply writer.
    SELECT p.id INTO v_project FROM public.projects p
      WHERE p.lead_id = v_candidate FOR UPDATE SKIP LOCKED;
    IF v_project IS NULL AND EXISTS (
      SELECT 1 FROM public.projects p WHERE p.lead_id = v_candidate
    ) THEN CONTINUE; END IF;

    PERFORM 1 FROM public.project_leads l
      WHERE l.id = v_candidate AND l.created_at < p_cutoff
      FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN CONTINUE; END IF;

    -- Re-read under locks: associations or quote drafts may have appeared since
    -- the scan. A lead lock prevents new FK references from being committed.
    SELECT p.id INTO v_current_project FROM public.projects p
      WHERE p.lead_id = v_candidate;
    IF v_current_project IS DISTINCT FROM v_project THEN CONTINUE; END IF;

    DELETE FROM public.project_leads l
      WHERE l.id = v_candidate AND l.created_at < p_cutoff
        AND NOT EXISTS (
          SELECT 1 FROM eventnexus_billing_private.project_quote_drafts d
          WHERE d.lead_id = l.id
        );
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_deleted := v_deleted + v_count;
  END LOOP;

  -- Counts share one snapshot; no lead, actor, scope, or contact is returned.
  SELECT count(*) FILTER (WHERE NOT held), count(*) FILTER (WHERE held)
    INTO v_eligible, v_quote_linked
    FROM (
      SELECT EXISTS (
        SELECT 1 FROM eventnexus_billing_private.project_quote_drafts d
        WHERE d.lead_id = l.id
      ) AS held
      FROM public.project_leads l WHERE l.created_at < p_cutoff
    ) AS remaining;
  RETURN jsonb_build_object(
    'deleted', v_deleted, 'remainingEligible', v_eligible, 'quoteLinked', v_quote_linked
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_expired_project_leads(timestamptz, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_project_leads(timestamptz, integer)
  TO service_role;
COMMIT;
