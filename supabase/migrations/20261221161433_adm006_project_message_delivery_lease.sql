BEGIN;

CREATE TABLE public.project_message_deliveries (
  message_id uuid PRIMARY KEY REFERENCES public.project_messages(id) ON DELETE CASCADE,
  sender_address text NOT NULL,
  recipient_address text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  first_attempt_at timestamptz NOT NULL,
  state text NOT NULL CHECK (state IN ('claimed', 'accepted', 'rejected', 'unknown')),
  claim_token uuid,
  claim_until timestamptz,
  provider_id text UNIQUE,
  unknown_reason text CHECK (unknown_reason IN ('response_uncertain', 'retry_window_elapsed')),
  CONSTRAINT delivery_claim_shape CHECK (
    (state = 'claimed' AND claim_token IS NOT NULL AND claim_until IS NOT NULL)
    OR (state <> 'claimed' AND claim_token IS NULL AND claim_until IS NULL)
  ),
  CONSTRAINT delivery_acceptance_shape CHECK ((state = 'accepted') = (provider_id IS NOT NULL)),
  CONSTRAINT delivery_uncertainty_shape CHECK ((state = 'unknown') = (unknown_reason IS NOT NULL))
);

ALTER TABLE public.project_message_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.project_message_deliveries FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.project_message_deliveries TO service_role;

CREATE FUNCTION public.claim_project_message_delivery(
  p_project_id uuid, p_message_id uuid, p_actor_id uuid, p_from text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_now timestamptz;
  v_message public.project_messages%ROWTYPE;
  v_existing public.project_message_deliveries%ROWTYPE;
  v_to text;
  v_token uuid;
  v_retry boolean := false;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=p_actor_id AND role='admin')
    OR p_from IS NULL OR char_length(p_from)>320 OR p_from !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+$'
  THEN RETURN jsonb_build_object('kind','unavailable'); END IF;

  SELECT * INTO v_message FROM public.project_messages
    WHERE id=p_message_id AND project_id=p_project_id AND draft_admin_id=p_actor_id
      AND draft_lead_id IS NOT NULL AND sender_type='admin' AND NOT sent_via_email
    FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','unavailable'); END IF;

  SELECT l.email INTO v_to FROM public.projects p
    JOIN public.project_leads l ON l.id=p.lead_id
    WHERE p.id=p_project_id AND l.id=v_message.draft_lead_id
      AND l.email ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+$'
    FOR SHARE OF p,l;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','unavailable'); END IF;

  v_now := clock_timestamp();
  v_token := gen_random_uuid();
  SELECT * INTO v_existing FROM public.project_message_deliveries WHERE message_id=p_message_id FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.project_message_deliveries
      (message_id,sender_address,recipient_address,subject,body,first_attempt_at,state,claim_token,claim_until)
    VALUES
      (p_message_id,p_from,v_to,v_message.subject,v_message.body,v_now,'claimed',v_token,v_now+interval '60 seconds')
    RETURNING * INTO v_existing;
  ELSE
    IF v_existing.state='accepted' THEN RETURN jsonb_build_object('kind','already_accepted'); END IF;
    IF v_existing.state='rejected' THEN RETURN jsonb_build_object('kind','unavailable'); END IF;
    IF v_existing.state='claimed' AND v_existing.claim_until>v_now THEN RETURN jsonb_build_object('kind','busy'); END IF;
    IF v_existing.first_attempt_at>v_now OR v_now>=v_existing.first_attempt_at+interval '23 hours'
       OR v_existing.sender_address IS DISTINCT FROM p_from OR v_existing.recipient_address IS DISTINCT FROM v_to
       OR v_existing.subject IS DISTINCT FROM v_message.subject OR v_existing.body IS DISTINCT FROM v_message.body
    THEN RETURN jsonb_build_object('kind','needs_reconciliation'); END IF;
    v_retry := true;
    UPDATE public.project_message_deliveries
      SET state='claimed',claim_token=v_token,claim_until=v_now+interval '60 seconds',unknown_reason=NULL
      WHERE message_id=p_message_id RETURNING * INTO v_existing;
  END IF;

  RETURN jsonb_build_object(
    'kind','claimed','token',v_token,
    'firstAttemptAt',floor(extract(epoch FROM v_existing.first_attempt_at)*1000),
    'claimUntil',floor(extract(epoch FROM v_existing.claim_until)*1000),
    'previouslyUncertain',v_retry,
    'message',jsonb_build_object('from',v_existing.sender_address,'to',v_existing.recipient_address,
      'subject',v_existing.subject,'text',v_existing.body)
  );
END;
$$;

CREATE FUNCTION public.settle_project_message_delivery(
  p_message_id uuid, p_token uuid, p_state text, p_provider_id text, p_unknown_reason text
) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF p_state IS NULL OR p_state NOT IN ('accepted','rejected','unknown')
    OR (p_state='accepted' AND (p_provider_id IS NULL OR p_provider_id !~ '[^[:space:]]' OR char_length(p_provider_id)>256))
    OR (p_state<>'accepted' AND p_provider_id IS NOT NULL)
    OR (p_state='unknown' AND (p_unknown_reason IS NULL OR p_unknown_reason NOT IN ('response_uncertain','retry_window_elapsed')))
    OR (p_state<>'unknown' AND p_unknown_reason IS NOT NULL)
  THEN RETURN false; END IF;
  UPDATE public.project_message_deliveries
    SET state=p_state,provider_id=p_provider_id,unknown_reason=p_unknown_reason,claim_token=NULL,claim_until=NULL
    WHERE message_id=p_message_id AND state='claimed' AND claim_token=p_token AND claim_until>clock_timestamp();
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_project_message_delivery(uuid,uuid,uuid,text),
  public.settle_project_message_delivery(uuid,uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_project_message_delivery(uuid,uuid,uuid,text),
  public.settle_project_message_delivery(uuid,uuid,text,text,text) TO service_role;

COMMIT;