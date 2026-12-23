import type { APIRoute } from 'astro';
import type { AdminSession } from '../auth/session';
import { getSupabaseServerClient } from '../supabase/server';
import { receiptSenderMailbox } from '../webhooks/project-delivery-receipt';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const mailbox = /^[^\s@<>]+@[^\s@<>]+$/u;
const date = /^\d{4}-\d{2}-\d{2}$/u;
type Env = Record<string, string | undefined>;
const validMailbox = (value: string) =>
  value.length <= 320 && mailbox.test(value) && !/[\x00-\x1f\x7f]/u.test(value);

export function manualReplyMailbox(env: Env) {
  return env.EVENTNEXUS_PROJECT_MANUAL_REPLY_ENABLED === 'true' &&
    env.SUPABASE_MOCK_MODE !== 'true'
    ? receiptSenderMailbox(env.RESEND_FROM_EMAIL)
    : null;
}

type ManualReply = {
  id: string;
  project_id: string;
  lead_id: string;
  recorded_by: string;
  recorded_at: string;
  reported_sender: string;
  reported_recipient: string;
  received_date: string;
  subject: string;
  body: string;
};

function isReply(
  value: unknown,
  project: string,
  lead: string
): value is ManualReply {
  if (!value || typeof value !== 'object') return false;
  const r = value as ManualReply;
  return (
    r.project_id === project &&
    r.lead_id === lead &&
    typeof r.id === 'string' &&
    uuid.test(r.id) &&
    typeof r.recorded_by === 'string' &&
    uuid.test(r.recorded_by) &&
    typeof r.recorded_at === 'string' &&
    Number.isFinite(Date.parse(r.recorded_at)) &&
    typeof r.reported_sender === 'string' &&
    validMailbox(r.reported_sender) &&
    typeof r.reported_recipient === 'string' &&
    validMailbox(r.reported_recipient) &&
    typeof r.received_date === 'string' &&
    date.test(r.received_date) &&
    typeof r.subject === 'string' &&
    r.subject.length <= 320 &&
    typeof r.body === 'string' &&
    r.body.length <= 16000
  );
}

/** Independent history: missing migration or failed read cannot hide outgoing mail. */
export async function readManualReplies(
  admin: AdminSession | null | undefined,
  project: string,
  lead: string
): Promise<ManualReply[] | null> {
  if (
    admin?.role !== 'admin' ||
    !uuid.test(admin.user.id) ||
    !uuid.test(project) ||
    !uuid.test(lead) ||
    !manualReplyMailbox(process.env)
  )
    return null;
  try {
    const { data, error } = await getSupabaseServerClient()
      .from('project_manual_replies')
      .select(
        'id,project_id,lead_id,recorded_by,recorded_at,reported_sender,reported_recipient,received_date,subject,body'
      )
      .eq('project_id', project)
      .eq('lead_id', lead)
      .order('recorded_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(10);
    if (
      error ||
      !Array.isArray(data) ||
      data.length > 10 ||
      !data.every((row) => isReply(row, project, lead))
    )
      return null;
    return data;
  } catch {
    return null;
  }
}

const fields = [
  'id',
  'lead',
  'sender',
  'recipient',
  'receivedDate',
  'subject',
  'body',
  'confirmed',
];
const statuses = {
  forbidden: 403,
  not_found: 404,
  stale: 409,
  conflict: 409,
  invalid: 400,
} as const;

function reply(kind: string, status: number, id?: string) {
  return Response.json(id ? { kind, id } : { kind }, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  });
}

async function parseReply(request: Request, recipient: string) {
  if (
    request.headers.get('content-type')?.split(';')[0] !==
    'application/x-www-form-urlencoded'
  )
    return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let raw = '',
    byteCount = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      byteCount += value.byteLength;
      if (byteCount > 110000) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      raw += decoder.decode(value, { stream: true });
    }
    const form = new URLSearchParams(raw + decoder.decode());
    if (
      [...form.keys()].some((field) => !fields.includes(field)) ||
      fields.some((field) => form.getAll(field).length !== 1)
    )
      return null;
    const id = form.get('id')!,
      lead = form.get('lead')!,
      sender = form.get('sender')!,
      confirmedRecipient = form.get('recipient')!,
      receivedDate = form.get('receivedDate')!,
      subject = form.get('subject')!,
      body = form.get('body')!;
    if (
      !uuid.test(id) ||
      !uuid.test(lead) ||
      !validMailbox(sender) ||
      confirmedRecipient !== recipient ||
      form.get('confirmed') !== 'yes' ||
      !date.test(receivedDate) ||
      receivedDate < '2000-01-01' ||
      !Number.isFinite(Date.parse(receivedDate)) ||
      new Date(receivedDate).toISOString().slice(0, 10) !== receivedDate ||
      !subject.trim() ||
      subject.length > 160 ||
      /[\x00-\x1f\x7f]/u.test(subject) ||
      !body.trim() ||
      body.length > 8000 ||
      body.includes('\0')
    )
      return null;
    return {
      id: id.toLowerCase(),
      lead: lead.toLowerCase(),
      sender,
      recipient,
      receivedDate,
      subject,
      body,
    };
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

/** Internal attestation only: this route never calls the mail provider. */
export const saveManualReply: APIRoute = async ({
  locals,
  params,
  request,
}) => {
  const { admin } = locals as { admin?: AdminSession };
  if (
    admin?.role !== 'admin' ||
    !uuid.test(admin.user.id) ||
    request.headers.get('origin') !== new URL(request.url).origin
  )
    return reply('forbidden', 403);
  const recipient = manualReplyMailbox(process.env);
  if (!recipient) return reply('not_found', 404);
  const project = params.id?.toLowerCase();
  if (!project || !uuid.test(project)) return reply('not_found', 404);
  const entry = await parseReply(request, recipient);
  if (!entry) return reply('invalid', 400);
  try {
    const db = getSupabaseServerClient();
    if (!('rpc' in db)) return reply('unavailable', 503);
    const { data, error } = await db.rpc('record_manual_project_reply', {
      p_project_id: project,
      p_lead_id: entry.lead,
      p_intent_id: entry.id,
      p_actor_id: admin.user.id,
      p_sender: entry.sender,
      p_recipient: entry.recipient,
      p_received_date: entry.receivedDate,
      p_subject: entry.subject,
      p_body: entry.body,
    });
    if (!error && data === 'saved') return reply('saved', 200, entry.id);
    if (!error && typeof data === 'string' && Object.hasOwn(statuses, data))
      return reply(data, statuses[data as keyof typeof statuses]);
  } catch {
    /* Never log copied mail content or sender. */
  }
  return reply('unavailable', 503);
};
