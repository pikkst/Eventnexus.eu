-- ADM-005: versioned project status transitions and append-only application audit.
BEGIN;
ALTER TABLE public.projects ADD COLUMN status_revision integer NOT NULL DEFAULT 0
  CHECK (status_revision >= 0);

CREATE TABLE public.project_status_events (
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  revision integer NOT NULL CHECK (revision > 0),
  from_status text NOT NULL,
  to_status text NOT NULL CHECK (to_status <> from_status),
  admin_user_id uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reason text CHECK (reason IS NULL OR length(reason) BETWEEN 1 AND 1000),
  archive_override boolean NOT NULL DEFAULT false,
  PRIMARY KEY (project_id, revision)
);
ALTER TABLE public.project_status_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.project_status_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.project_status_events TO service_role;

CREATE FUNCTION public.change_project_status(
  p_project_id uuid,
  p_expected_revision integer,
  p_target text,
  p_admin_user_id uuid,
  p_confirmed boolean DEFAULT false,
  p_archive_override boolean DEFAULT false,
  p_reason text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_from text;
  v_revision integer;
  v_regular boolean;
  v_override boolean;
  v_reason text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_admin_user_id AND role = 'admin') THEN
    RETURN jsonb_build_object('kind', 'forbidden');
  END IF;
  IF p_expected_revision IS NULL OR p_expected_revision < 0 OR p_target IS NULL THEN
    RETURN jsonb_build_object('kind', 'invalid_transition');
  END IF;

  SELECT status, status_revision INTO v_from, v_revision
    FROM public.projects WHERE id = p_project_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind', 'not_found'); END IF;
  IF v_revision <> p_expected_revision THEN RETURN jsonb_build_object('kind', 'stale'); END IF;

  v_regular := CASE v_from
    WHEN 'new' THEN p_target IN ('reviewed','rejected')
    WHEN 'reviewed' THEN p_target IN ('accepted','rejected','new')
    WHEN 'accepted' THEN p_target = 'in_progress'
    WHEN 'in_progress' THEN p_target IN ('awaiting_client_input','delivered','blocked','on_hold')
    WHEN 'awaiting_client_input' THEN p_target IN ('in_progress','blocked')
    WHEN 'blocked' THEN p_target IN ('in_progress','on_hold')
    WHEN 'on_hold' THEN p_target IN ('in_progress','archived')
    WHEN 'delivered' THEN p_target IN ('completed','in_progress')
    WHEN 'completed' THEN p_target = 'archived'
    WHEN 'rejected' THEN p_target = 'archived'
    ELSE false
  END;
  v_override := NOT v_regular AND v_from <> 'archived' AND p_target = 'archived'
    AND p_archive_override IS TRUE;
  IF NOT v_regular AND NOT v_override THEN RETURN jsonb_build_object('kind', 'invalid_transition'); END IF;
  IF p_target IN ('archived','rejected') AND p_confirmed IS NOT TRUE THEN
    RETURN jsonb_build_object('kind', 'confirmation_required');
  END IF;
  v_reason := NULLIF(regexp_replace(p_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  IF length(v_reason) > 1000 THEN RETURN jsonb_build_object('kind', 'invalid_note'); END IF;
  IF v_from = 'delivered' AND p_target = 'in_progress' AND v_reason IS NULL THEN
    RETURN jsonb_build_object('kind', 'note_required');
  END IF;

  UPDATE public.projects SET status = p_target, status_revision = v_revision + 1
    WHERE id = p_project_id;
  INSERT INTO public.project_status_events
    (project_id, revision, from_status, to_status, admin_user_id, reason, archive_override)
    VALUES (p_project_id, v_revision + 1, v_from, p_target, p_admin_user_id, v_reason, v_override);

  RETURN jsonb_build_object('kind', 'ok', 'status', p_target, 'revision', v_revision + 1);
END;
$$;

REVOKE ALL ON FUNCTION public.change_project_status(uuid, integer, text, uuid, boolean, boolean, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.change_project_status(uuid, integer, text, uuid, boolean, boolean, text)
  TO service_role;
COMMIT;
