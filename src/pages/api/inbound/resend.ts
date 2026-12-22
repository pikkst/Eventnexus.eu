import type { APIRoute } from 'astro';
import { Webhook } from 'standardwebhooks';
import { readWebhookBody } from '../webhooks/resend';
import {
  configuredMailbox,
  inboundEnabled,
  inboundMetadata,
} from '../../../lib/webhooks/inbound-email';
import { getSupabaseServerClient } from '../../../lib/supabase/server';

export const prerender = false;
function reply(kind: string, status: number) {
  return Response.json(
    { kind },
    {
      status,
      headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
    }
  );
}
export const POST: APIRoute = async ({ request }) => {
  const secret = process.env.RESEND_INBOUND_WEBHOOK_SECRET;
  const mailbox = configuredMailbox();
  if (!inboundEnabled() || !secret || !mailbox)
    return reply('unavailable', 503);
  const id =
    request.headers.get('svix-id') || request.headers.get('webhook-id');
  const timestamp =
    request.headers.get('svix-timestamp') ||
    request.headers.get('webhook-timestamp');
  const signature =
    request.headers.get('svix-signature') ||
    request.headers.get('webhook-signature');
  if (
    !id ||
    id.length > 256 ||
    !timestamp ||
    !/^\d{1,12}$/u.test(timestamp) ||
    !signature
  )
    return reply('invalid_headers', 400);
  const raw = await readWebhookBody(request);
  if (raw instanceof Response) {
    raw.headers.set('Cache-Control', 'no-store');
    raw.headers.set('X-Robots-Tag', 'noindex');
    return raw;
  }
  let webhook: Webhook;
  try {
    webhook = new Webhook(secret);
  } catch {
    return reply('unavailable', 503);
  }
  let payload: unknown;
  try {
    payload = webhook.verify(raw, {
      'webhook-id': id,
      'webhook-timestamp': timestamp,
      'webhook-signature': signature,
    });
  } catch (error) {
    return reply(
      error instanceof SyntaxError ? 'invalid_json' : 'invalid_signature',
      error instanceof SyntaxError ? 400 : 401
    );
  }
  const metadata = inboundMetadata(payload, mailbox);
  // Unsupported or unrelated data never reaches the database or logs.
  if (!metadata) return reply('ignored', 200);
  if (process.env.SUPABASE_MOCK_MODE === 'true')
    return reply('unavailable', 503);
  try {
    const db = getSupabaseServerClient();
    if (!('rpc' in db)) return reply('unavailable', 503);
    const { data, error } = await db.rpc('record_inbound_mail_review', {
      p_provider_id: metadata.provider_id,
      p_sender: metadata.sender,
      p_recipient: metadata.recipient,
      p_subject: metadata.subject,
      p_received_at: metadata.received_at,
    });
    if (!error && (data === 'recorded' || data === 'duplicate'))
      return reply(data, 200);
    if (!error && data === 'conflict') return reply('conflict', 409);
  } catch {
    /* No private provider fields in logs or responses. */
  }
  return reply('unavailable', 503);
};
