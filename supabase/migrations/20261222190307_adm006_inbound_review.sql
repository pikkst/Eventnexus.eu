BEGIN;
-- Metadata only. Message bodies, headers and attachments remain at the provider.
CREATE TABLE public.inbound_mail_review (
  provider_id uuid PRIMARY KEY,
  sender text NOT NULL CHECK (char_length(sender) BETWEEN 3 AND 320),
  recipient text NOT NULL CHECK (char_length(recipient) BETWEEN 3 AND 320),
  subject text NOT NULL CHECK (char_length(subject) <= 512),
  received_at timestamptz NOT NULL CHECK (isfinite(received_at))
);
CREATE INDEX inbound_mail_review_recipient_date_idx ON public.inbound_mail_review
  (recipient, received_at DESC, provider_id DESC);
ALTER TABLE public.inbound_mail_review ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inbound_mail_review FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.inbound_mail_review TO service_role;

CREATE FUNCTION public.record_inbound_mail_review(
  p_provider_id uuid, p_sender text, p_recipient text, p_subject text, p_received_at timestamptz
) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.inbound_mail_review(provider_id, sender, recipient, subject, received_at)
    VALUES(p_provider_id, p_sender, p_recipient, p_subject, p_received_at)
    ON CONFLICT (provider_id) DO NOTHING;
  IF FOUND THEN RETURN 'recorded'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.inbound_mail_review WHERE provider_id = p_provider_id
      AND sender = p_sender AND recipient = p_recipient
      AND subject = p_subject AND received_at = p_received_at
  ) THEN RETURN 'duplicate'; END IF;
  RETURN 'conflict';
END $$;
REVOKE ALL ON FUNCTION public.record_inbound_mail_review(uuid,text,text,text,timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_inbound_mail_review(uuid,text,text,text,timestamptz) TO service_role;
COMMIT;
