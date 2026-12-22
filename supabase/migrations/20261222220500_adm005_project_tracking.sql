-- ADM-005: independent optimistic revision for admin-only tracking fields.
BEGIN;
ALTER TABLE public.projects ADD COLUMN tracking_revision integer NOT NULL DEFAULT 0
  CHECK (tracking_revision >= 0);
CREATE FUNCTION public.update_project_tracking(
  p_project_id uuid, p_expected_revision integer, p_actor_id uuid,
  p_admin_notes text, p_lead_score integer, p_next_action text,
  p_follow_up_date date, p_assigned_admin_id uuid, p_project_value_estimate numeric
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE v_revision integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=p_actor_id AND role='admin') THEN
    RETURN jsonb_build_object('kind','forbidden');
  END IF;
  IF p_expected_revision IS NULL OR p_expected_revision < 0 OR p_lead_score IS NULL
    OR p_lead_score NOT BETWEEN 0 AND 100
    OR char_length(p_admin_notes) > 4000 OR char_length(p_next_action) > 500
    OR (p_follow_up_date IS NOT NULL AND p_follow_up_date NOT BETWEEN DATE '2000-01-01' AND DATE '2100-12-31')
    OR (p_project_value_estimate IS NOT NULL AND
       (p_project_value_estimate < 0 OR p_project_value_estimate > 9999999999.99
        OR scale(p_project_value_estimate) > 2))
  THEN RETURN jsonb_build_object('kind','invalid'); END IF;
  IF p_assigned_admin_id IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM public.profiles WHERE id=p_assigned_admin_id AND role='admin')
  THEN RETURN jsonb_build_object('kind','invalid_assignee'); END IF;
  SELECT tracking_revision INTO v_revision FROM public.projects WHERE id=p_project_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
  IF v_revision <> p_expected_revision THEN RETURN jsonb_build_object('kind','stale'); END IF;
  UPDATE public.projects SET
    admin_notes=p_admin_notes, lead_score=p_lead_score, next_action=p_next_action,
    follow_up_date=p_follow_up_date, assigned_admin_id=p_assigned_admin_id,
    project_value_estimate=p_project_value_estimate, tracking_revision=v_revision+1
  WHERE id=p_project_id;
  RETURN jsonb_build_object('kind','ok','revision',v_revision+1);
END $$;
REVOKE ALL ON FUNCTION public.update_project_tracking(uuid,integer,uuid,text,integer,text,date,uuid,numeric)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_project_tracking(uuid,integer,uuid,text,integer,text,date,uuid,numeric)
  TO service_role;
COMMIT;
