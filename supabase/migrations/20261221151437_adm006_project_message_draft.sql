BEGIN;

ALTER TABLE public.project_messages
  ADD COLUMN draft_admin_id uuid,
  ADD COLUMN draft_lead_id uuid,
  ADD CONSTRAINT project_message_draft_identity_pair
    CHECK ((draft_admin_id IS NULL) = (draft_lead_id IS NULL));

CREATE FUNCTION public.save_project_message_draft(
  p_project_id uuid,
  p_intent_id uuid,
  p_actor_id uuid,
  p_sender text,
  p_kind text,
  p_subject text,
  p_body text
) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_lead_id uuid;
BEGIN
  IF p_actor_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = p_actor_id AND role = 'admin'
  ) THEN RETURN 'forbidden'; END IF;
  IF p_project_id IS NULL OR p_intent_id IS NULL OR p_sender IS NULL
     OR char_length(p_sender) > 320 OR p_sender !~ '^[^[:space:]@]+@[^[:space:]@]+$'
     OR p_kind IS NULL OR p_kind NOT IN (
       'custom','acknowledgment','clarification_request','proposal_sent','status_update','delivery_notification')
     OR p_subject IS NULL OR p_subject !~ '[^[:space:]]'
     OR char_length(p_subject) > 160 OR p_subject ~ '[[:cntrl:]]'
     OR p_body IS NULL OR p_body !~ '[^[:space:]]' OR char_length(p_body) > 8000
  THEN RETURN 'invalid'; END IF;

  SELECT lead_id INTO v_lead_id
    FROM public.projects WHERE id = p_project_id FOR SHARE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v_lead_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.project_leads WHERE id = v_lead_id
      AND email ~ '^[^[:space:]@]+@[^[:space:]@]+$'
  ) THEN RETURN 'missing_recipient'; END IF;

  INSERT INTO public.project_messages
    (id, project_id, sender_email, message_type, subject, body, draft_admin_id, draft_lead_id)
  VALUES
    (p_intent_id, p_project_id, p_sender, p_kind, p_subject, p_body, p_actor_id, v_lead_id)
  ON CONFLICT (id) DO NOTHING;
  IF FOUND THEN RETURN 'saved'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.project_messages
    WHERE id = p_intent_id AND project_id = p_project_id AND draft_admin_id = p_actor_id
      AND draft_lead_id = v_lead_id AND sender_email = p_sender AND sender_type = 'admin'
      AND message_type = p_kind AND subject = p_subject AND body = p_body
  ) THEN RETURN 'saved'; END IF;
  RETURN 'conflict';
END;
$$;

REVOKE ALL ON FUNCTION public.save_project_message_draft(uuid,uuid,uuid,text,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_project_message_draft(uuid,uuid,uuid,text,text,text,text)
  TO service_role;

COMMIT;