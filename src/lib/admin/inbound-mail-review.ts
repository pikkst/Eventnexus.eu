import type { AdminSession } from '../auth/session';
import { getSupabaseServerClient } from '../supabase/server';
import {
  configuredMailbox,
  inboundEnabled,
  isExactInboxRecipient,
  record,
  uuid,
  type InboundMetadata,
} from '../webhooks/inbound-email';

const columns = 'provider_id,sender,recipient,subject,received_at';
function isMetadata(value: unknown, mailbox: string): value is InboundMetadata {
  const row = record(value);
  return (
    !!row &&
    typeof row.provider_id === 'string' &&
    uuid.test(row.provider_id) &&
    row.recipient === mailbox &&
    typeof row.sender === 'string' &&
    row.sender.length <= 320 &&
    typeof row.subject === 'string' &&
    row.subject.length <= 1024 &&
    typeof row.received_at === 'string' &&
    Number.isFinite(Date.parse(row.received_at))
  );
}
export async function readInboundReview(
  admin: AdminSession | null | undefined,
  id?: string
): Promise<
  | { kind: 'ok'; messages: InboundMetadata[] }
  | { kind: 'forbidden' | 'unavailable' | 'not_found' }
> {
  if (admin?.role !== 'admin' || !admin.user?.id) return { kind: 'forbidden' };
  const mailbox = configuredMailbox();
  if (
    !inboundEnabled() ||
    !mailbox ||
    process.env.SUPABASE_MOCK_MODE === 'true'
  )
    return { kind: 'unavailable' };
  if (id !== undefined && !uuid.test(id)) return { kind: 'not_found' };
  try {
    let query = getSupabaseServerClient()
      .from('inbound_mail_review')
      .select(columns)
      .eq('recipient', mailbox);
    if (id !== undefined) query = query.eq('provider_id', id.toLowerCase());
    const { data, error } = await query
      .order('received_at', { ascending: false })
      .order('provider_id', { ascending: false })
      .limit(id ? 1 : 50);
    if (
      error ||
      !Array.isArray(data) ||
      !data.every((row) => isMetadata(row, mailbox))
    )
      return { kind: 'unavailable' };
    if (
      id !== undefined &&
      (data.length !== 1 || data[0].provider_id !== id.toLowerCase())
    )
      return { kind: 'not_found' };
    return { kind: 'ok', messages: data };
  } catch {
    return { kind: 'unavailable' };
  }
}

export type InboundText =
  | { kind: 'ok'; text: string; truncated: boolean }
  | { kind: 'unavailable' | 'too_large' | 'no_text' };
const maxResponse = 256 * 1024;
const maxText = 16 * 1024;
/** Deliberate admin read only. The API origin is fixed and redirects are never followed. */
export async function readInboundText(
  admin: AdminSession | null | undefined,
  metadata: InboundMetadata,
  apiKey: string | undefined,
  request: typeof fetch = fetch
): Promise<InboundText> {
  if (
    admin?.role !== 'admin' ||
    !admin.user?.id ||
    !apiKey ||
    !uuid.test(metadata.provider_id)
  )
    return { kind: 'unavailable' };
  try {
    const response = await request(
      'https://api.resend.com/emails/receiving/' +
        metadata.provider_id +
        '?html_format=cid',
      {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
        headers: {
          Authorization: 'Bearer ' + apiKey,
          Accept: 'application/json',
        },
      }
    );
    if (
      !response.ok ||
      !response.headers
        .get('content-type')
        ?.toLowerCase()
        .includes('application/json')
    )
      return { kind: 'unavailable' };
    if (Number(response.headers.get('content-length')) > maxResponse) {
      void response.body?.cancel().catch(() => undefined);
      return { kind: 'too_large' };
    }
    const reader = response.body?.getReader();
    if (!reader) return { kind: 'unavailable' };
    let raw = '',
      byteCount = 0;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          raw += decoder.decode();
          break;
        }
        byteCount += value.byteLength;
        if (byteCount > maxResponse) {
          void reader.cancel().catch(() => undefined);
          return { kind: 'too_large' };
        }
        raw += decoder.decode(value, { stream: true });
      }
    } finally {
      reader.releaseLock();
    }
    const data = record(JSON.parse(raw));
    if (
      !data ||
      data.object !== 'email' ||
      data.id !== metadata.provider_id ||
      !isExactInboxRecipient(data, metadata.recipient)
    )
      return { kind: 'unavailable' };
    if (typeof data.text !== 'string' || !data.text.trim())
      return { kind: 'no_text' };
    const text = data.text.replace(/\x00/gu, '');
    const points = Array.from(text);
    return {
      kind: 'ok',
      text: points.slice(0, maxText).join(''),
      truncated: points.length > maxText,
    };
  } catch {
    return { kind: 'unavailable' };
  }
}
