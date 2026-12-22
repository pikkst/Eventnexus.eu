BEGIN;

-- Existing drafts, including smoke drafts, stay ineligible.
ALTER TABLE public.project_messages ADD COLUMN customer_delivery_eligible boolean NOT NULL DEFAULT false;

CREATE FUNCTION public.save_customer_project_message_draft(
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
    (id, project_id, sender_email, message_type, subject, body, draft_admin_id, draft_lead_id, customer_delivery_eligible)
  VALUES
    (p_intent_id, p_project_id, p_sender, p_kind, p_subject, p_body, p_actor_id, v_lead_id, true)
  ON CONFLICT (id) DO NOTHING;
  IF FOUND THEN RETURN 'saved'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.project_messages
    WHERE id = p_intent_id AND project_id = p_project_id AND draft_admin_id = p_actor_id
      AND draft_lead_id = v_lead_id AND sender_email = p_sender AND sender_type = 'admin'
      AND message_type = p_kind AND subject = p_subject AND body = p_body AND customer_delivery_eligible
  ) THEN RETURN 'saved'; END IF;
  RETURN 'conflict';
END;
$$;

REVOKE ALL ON FUNCTION public.save_customer_project_message_draft(uuid,uuid,uuid,text,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_customer_project_message_draft(uuid,uuid,uuid,text,text,text,text)
  TO service_role;


CREATE FUNCTION public.claim_customer_project_message_delivery(
  p_project_id uuid, p_message_id uuid, p_actor_id uuid, p_from text,
  p_confirmed_to text, p_confirmed_subject text, p_confirmed_body text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_message public.project_messages%ROWTYPE;
  v_delivery public.project_message_deliveries%ROWTYPE;
  v_to text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id=p_actor_id AND role='admin'
  ) THEN RETURN jsonb_build_object('kind','unavailable'); END IF;

  -- Match the lock order of the existing lease function. Keep these locks
  -- through the canonical claim so confirmation cannot race recipient edits.
  SELECT * INTO v_message FROM public.project_messages
    WHERE id=p_message_id AND project_id=p_project_id AND draft_admin_id=p_actor_id
      AND draft_lead_id IS NOT NULL AND sender_type='admin' AND NOT sent_via_email
      AND customer_delivery_eligible
    FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
  SELECT l.email INTO v_to FROM public.projects p
    JOIN public.project_leads l ON l.id=p.lead_id
    WHERE p.id=p_project_id AND l.id=v_message.draft_lead_id
      AND char_length(l.email) <= 320
      AND l.email ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+$'
    FOR SHARE OF p,l;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','unavailable'); END IF;

  IF v_to IS DISTINCT FROM p_confirmed_to
    OR v_message.subject IS DISTINCT FROM p_confirmed_subject
    OR v_message.body IS DISTINCT FROM p_confirmed_body
  THEN RETURN jsonb_build_object('kind','confirmation_changed'); END IF;

  SELECT * INTO v_delivery FROM public.project_message_deliveries
    WHERE message_id=p_message_id FOR UPDATE;
  IF FOUND THEN
    IF v_delivery.state='accepted' THEN RETURN jsonb_build_object('kind','already_accepted'); END IF;
    IF v_delivery.state='claimed' AND v_delivery.claim_until>clock_timestamp()
      THEN RETURN jsonb_build_object('kind','busy'); END IF;
    -- The customer action never reclaims a previous attempt, even if it is
    -- technically within the provider idempotency window.
    RETURN jsonb_build_object('kind','needs_reconciliation');
  END IF;

  RETURN public.claim_project_message_delivery(p_project_id,p_message_id,p_actor_id,p_from);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_customer_project_message_delivery(uuid,uuid,uuid,text,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_customer_project_message_delivery(uuid,uuid,uuid,text,text,text,text)
  TO service_role;

COMMIT;
