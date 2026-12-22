import type { APIRoute } from 'astro';
import { Webhook } from 'standardwebhooks';
import {
  projectDeliveryReceipt,
  projectMailReceiptsEnabled,
  receiptSenderMailbox,
} from '../../../lib/webhooks/project-delivery-receipt';
import { extractWebhookEvent } from '../../../lib/webhooks/resend';
import { getSupabaseServerClient } from '../../../lib/supabase/server';
import type { IdempotencyStore } from '../../../lib/webhooks/idempotency';
import {
  SupabaseIdempotencyStore,
  InMemoryIdempotencyStore,
} from '../../../lib/webhooks/idempotency';

export const prerender = false;

let cachedStore: IdempotencyStore | null = null;
let testStoreOverride: IdempotencyStore | null = null;

export function resetIdempotencyStore() {
  cachedStore = null;
  testStoreOverride = null;
}

export function setTestIdempotencyStore(store: IdempotencyStore) {
  testStoreOverride = store;
}

function createIdempotencyStore(): IdempotencyStore {
  if (testStoreOverride) {
    return testStoreOverride;
  }

  if (cachedStore) {
    return cachedStore;
  }

  const nodeEnv = globalThis.process?.env?.NODE_ENV;
  const webhookTestMode = globalThis.process?.env?.WEBHOOK_TEST_MODE;
  if (nodeEnv !== 'production' && webhookTestMode === 'true') {
    cachedStore = new InMemoryIdempotencyStore();
  } else {
    const supabase = getSupabaseServerClient();
    cachedStore = new SupabaseIdempotencyStore(supabase as any);
  }

  return cachedStore;
}

// Limit the actual UTF-8 bytes read, including requests without Content-Length.
const MAX_WEBHOOK_BYTES = 64 * 1024;
export async function readWebhookBody(
  request: Request
): Promise<string | Response> {
  const oversized = () =>
    Response.json({ error: 'Webhook body too large' }, { status: 413 });
  const declared = request.headers.get('content-length');
  if (declared !== null && Number(declared) > MAX_WEBHOOK_BYTES)
    return oversized();
  const reader = request.body?.getReader();
  if (!reader) return '';
  // Preserve BOMs in the signed bytes; reject invalid UTF-8 rather than mutating it.
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let raw = '';
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return raw + decoder.decode();
      size += value.byteLength;
      if (size > MAX_WEBHOOK_BYTES) {
        void reader.cancel().catch(() => undefined);
        return oversized();
      }
      raw += decoder.decode(value, { stream: true });
    }
  } catch {
    void reader.cancel().catch(() => undefined);
    return Response.json({ error: 'Invalid webhook body' }, { status: 400 });
  } finally {
    reader.releaseLock();
  }
}

export const POST: APIRoute = async ({ request }) => {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) {
    console.warn(
      'Webhook received but RESEND_WEBHOOK_SECRET is not configured'
    );
    return new Response(JSON.stringify({ error: 'Not configured' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const headers = Object.fromEntries(request.headers.entries());

  const webhookId = headers['webhook-id'] || headers['svix-id'];
  const webhookTimestamp =
    headers['webhook-timestamp'] || headers['svix-timestamp'];
  const webhookSignature =
    headers['webhook-signature'] || headers['svix-signature'];

  if (!webhookId || !webhookTimestamp || !webhookSignature) {
    return new Response(
      JSON.stringify({ error: 'Missing signature headers' }),
      {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }

  const timestampMs = Number(webhookTimestamp);
  if (!Number.isFinite(timestampMs)) {
    return new Response(JSON.stringify({ error: 'Invalid timestamp' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const now = Date.now();
  const normalizedTimestamp =
    timestampMs > 1_000_000_000_000 ? timestampMs : timestampMs * 1000;
  const fiveMinutes = 5 * 60 * 1000;

  if (Math.abs(now - normalizedTimestamp) > fiveMinutes) {
    return new Response(JSON.stringify({ error: 'Expired timestamp' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const rawBody = await readWebhookBody(request);
  if (rawBody instanceof Response) return rawBody;
  let webhook: Webhook;
  try {
    webhook = new Webhook(secret);
  } catch {
    return Response.json({ error: 'Not configured' }, { status: 500 });
  }
  let payload: unknown;
  try {
    // The pinned verifier checks the raw signature before parsing JSON.
    payload = webhook.verify(rawBody, {
      'webhook-id': webhookId,
      'webhook-timestamp': webhookTimestamp,
      'webhook-signature': webhookSignature,
    });
  } catch (error) {
    if (error instanceof SyntaxError)
      return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
    return Response.json({ error: 'Invalid signature' }, { status: 401 });
  }

  if (projectMailReceiptsEnabled()) {
    const sender = process.env.RESEND_FROM_EMAIL;
    if (!sender || !receiptSenderMailbox(sender))
      return Response.json(
        { error: 'Receipt sender not configured' },
        { status: 500 }
      );
    const receipt = projectDeliveryReceipt(payload, sender);
    // Shared-account events must never reach the legacy persistence/logging path.
    if (!receipt) return Response.json({ ok: true });
    // The receipt RPC claims the event and writes the outcome atomically.
    // Do not fall back to the legacy claim on an unavailable receipt store.
    try {
      const db = getSupabaseServerClient();
      if (!('rpc' in db)) throw new Error('Receipt store unavailable');
      const { data, error } = await db.rpc(
        'record_project_message_delivery_receipt',
        {
          p_event_id: webhookId,
          p_provider_id: receipt.providerEmailId,
          p_recipient: receipt.recipient,
          p_state: receipt.state,
          p_occurred_at: receipt.occurredAt,
        }
      );
      if (!error && ['recorded', 'ignored', 'duplicate'].includes(data)) {
        return Response.json(
          data === 'duplicate' ? { ok: true, duplicate: true } : { ok: true }
        );
      }
      if (!error && data === 'retry') {
        return Response.json(
          { error: 'Delivery settlement pending' },
          { status: 503 }
        );
      }
    } catch {
      // Do not expose or log provider identifiers, recipients or payloads.
    }
    console.error('Failed to record project mail receipt');
    return Response.json({ error: 'Database error' }, { status: 500 });
  }

  let event;
  try {
    event = extractWebhookEvent(rawBody);
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const store = createIdempotencyStore();

  try {
    const result = await store.claim({ id: webhookId, type: event.type });

    if (result === 'duplicate') {
      return new Response(JSON.stringify({ ok: true, duplicate: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  } catch (error) {
    console.error('Failed to record webhook event', error);
    return new Response(JSON.stringify({ error: 'Database error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  console.log(
    `Resend webhook event received: type=${event.type}, emailId=${event.emailId}`
  );

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
};
