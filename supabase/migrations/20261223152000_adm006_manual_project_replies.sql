BEGIN;

-- A manual record is not an authenticated provider receipt or an outgoing draft.
CREATE TABLE public.project_manual_replies (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL REFERENCES public.project_leads(id) ON DELETE CASCADE,
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  reported_sender text NOT NULL CHECK (char_length(reported_sender) BETWEEN 3 AND 320),
  reported_recipient text NOT NULL CHECK (char_length(reported_recipient) BETWEEN 3 AND 320),
  received_date date NOT NULL,
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 160),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 8000)
);
CREATE INDEX idx_project_manual_replies_history
  ON public.project_manual_replies(project_id, lead_id, recorded_at DESC, id DESC);
ALTER TABLE public.project_manual_replies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.project_manual_replies FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.project_manual_replies TO service_role;

CREATE FUNCTION public.record_manual_project_reply(
  p_project_id uuid, p_lead_id uuid, p_intent_id uuid, p_actor_id uuid,
  p_sender text, p_recipient text, p_received_date date, p_subject text, p_body text
) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_lead_id uuid;
  v_email text;
BEGIN
  IF p_actor_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id=p_actor_id AND role='admin'
  ) THEN RETURN 'forbidden'; END IF;
  IF p_project_id IS NULL OR p_lead_id IS NULL OR p_intent_id IS NULL
    OR p_sender IS NULL OR char_length(p_sender)>320 OR p_sender !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+$'
    OR p_recipient IS NULL OR char_length(p_recipient)>320 OR p_recipient !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+$'
    OR p_received_date IS NULL OR p_received_date < DATE '2000-01-01'
    OR p_received_date > (now() AT TIME ZONE 'Europe/Tallinn')::date
    OR p_subject IS NULL OR p_subject !~ '[^[:space:]]'
    OR char_length(p_subject)>160 OR p_subject ~ '[[:cntrl:]]'
    OR p_body IS NULL OR p_body !~ '[^[:space:]]' OR char_length(p_body)>8000
  THEN RETURN 'invalid'; END IF;

  -- Reject stale confirmation: lock both the association and current contact.
  SELECT lead_id INTO v_lead_id FROM public.projects WHERE id=p_project_id FOR SHARE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v_lead_id IS DISTINCT FROM p_lead_id THEN RETURN 'stale'; END IF;
  SELECT email INTO v_email FROM public.project_leads WHERE id=p_lead_id FOR SHARE;
  IF NOT FOUND OR v_email IS DISTINCT FROM p_sender THEN RETURN 'stale'; END IF;

  INSERT INTO public.project_manual_replies
    (id, project_id, lead_id, recorded_by, reported_sender, reported_recipient, received_date, subject, body)
  VALUES
    (p_intent_id, p_project_id, p_lead_id, p_actor_id, p_sender, p_recipient, p_received_date, p_subject, p_body)
  ON CONFLICT(id) DO NOTHING;
  IF FOUND THEN RETURN 'saved'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.project_manual_replies
    WHERE id=p_intent_id AND project_id=p_project_id AND lead_id=p_lead_id
      AND recorded_by=p_actor_id AND reported_sender=p_sender AND reported_recipient=p_recipient
      AND received_date=p_received_date AND subject=p_subject AND body=p_body
  ) THEN RETURN 'saved'; END IF;
  RETURN 'conflict';
END;
$$;
REVOKE ALL ON FUNCTION public.record_manual_project_reply(uuid,uuid,uuid,uuid,text,text,date,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_manual_project_reply(uuid,uuid,uuid,uuid,text,text,date,text,text)
  TO service_role;
COMMIT;
