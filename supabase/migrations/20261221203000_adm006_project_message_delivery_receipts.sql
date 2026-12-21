BEGIN;

-- Local projection of verified Resend outcomes; independent of send settlement.
CREATE TABLE public.project_message_delivery_receipts (
  message_id uuid PRIMARY KEY REFERENCES public.project_message_deliveries(message_id) ON DELETE CASCADE,
  state text NOT NULL CHECK (state IN ('delivered', 'bounced', 'failed', 'suppressed', 'complained')),
  occurred_at timestamptz NOT NULL
);
ALTER TABLE public.project_message_delivery_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.project_message_delivery_receipts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.project_message_delivery_receipts TO service_role;

CREATE FUNCTION public.record_project_message_delivery_receipt(
  p_event_id text, p_provider_id uuid, p_recipient text, p_state text, p_occurred_at timestamptz
) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_message_id uuid;
  v_pending boolean;
BEGIN
  IF p_event_id IS NULL OR char_length(p_event_id) NOT BETWEEN 1 AND 256
    OR p_provider_id IS NULL OR p_recipient IS NULL OR char_length(p_recipient) NOT BETWEEN 3 AND 320
    OR p_state IS NULL OR p_state NOT IN ('delivered','bounced','failed','suppressed','complained')
    OR p_occurred_at IS NULL OR NOT isfinite(p_occurred_at)
  THEN RAISE EXCEPTION 'Invalid receipt projection' USING ERRCODE = '22023'; END IF;

  IF EXISTS (SELECT 1 FROM public.webhook_events WHERE id = p_event_id)
  THEN RETURN 'duplicate'; END IF;

  -- Both branches use the same snapshot. A claim settling concurrently must
  -- either be visible as accepted or cause a retry without consuming the event.
  SELECT
    (SELECT message_id FROM public.project_message_deliveries
     WHERE provider_id = p_provider_id::text AND state = 'accepted'
       AND recipient_address = p_recipient AND first_attempt_at <= p_occurred_at),
    EXISTS (SELECT 1 FROM public.project_message_deliveries
     WHERE state = 'claimed' AND recipient_address = p_recipient
       AND first_attempt_at <= p_occurred_at
       AND claim_until > statement_timestamp() - interval '5 minutes')
    INTO v_message_id, v_pending;
  IF v_message_id IS NULL AND v_pending THEN RETURN 'retry'; END IF;

  INSERT INTO public.webhook_events (id, type)
    VALUES (p_event_id, 'email.' || p_state)
    ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN RETURN 'duplicate'; END IF;
  IF v_message_id IS NULL THEN RETURN 'ignored'; END IF;

  INSERT INTO public.project_message_delivery_receipts AS receipt (message_id, state, occurred_at)
    VALUES (v_message_id, p_state, p_occurred_at)
    ON CONFLICT (message_id) DO UPDATE SET
      state = excluded.state, occurred_at = excluded.occurred_at
    WHERE CASE
      WHEN receipt.state = 'complained' THEN excluded.state = 'complained'
        AND excluded.occurred_at > receipt.occurred_at
      WHEN excluded.state = 'complained' THEN true
      ELSE (excluded.occurred_at, array_position(ARRAY['delivered','failed','suppressed','bounced'], excluded.state))
          > (receipt.occurred_at, array_position(ARRAY['delivered','failed','suppressed','bounced'], receipt.state))
    END;
  RETURN 'recorded';
END;
$$;

REVOKE ALL ON FUNCTION public.record_project_message_delivery_receipt(text,uuid,text,text,timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_project_message_delivery_receipt(text,uuid,text,text,timestamptz)
  TO service_role;

COMMIT;
