import type { AdminSession } from '../auth/session';
import { getSupabaseServerClient } from '../supabase/server';
import {
  projectMailReceiptsEnabled,
  type ProjectDeliveryReceipt,
} from '../webhooks/project-delivery-receipt';
import { customerSendEnabled } from './project-customer-drafts';
import { choices } from './project-board';

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const projectFields = [
  'id',
  'lead_id',
  'status',
  'created_at',
  'updated_at',
  'admin_notes',
  'lead_score',
  'next_action',
  'follow_up_date',
  'assigned_admin_id',
  'project_value_estimate',
] as const;
const leadFields = [
  'id',
  'project_title',
  'full_name',
  'email',
  'phone_or_channel',
  'company_name',
  'region',
  'project_type',
  'idea_description',
  'target_users',
  'problem_to_solve',
  'desired_outcome',
  'timeline',
  'budget_range',
  'project_status',
  'existing_domain',
  'existing_url',
  'existing_repo',
  'existing_brand_assets',
  'extra_notes',
] as const;
const scopeFields = [
  'required_features',
  'technical_needs',
  'integrations',
] as const;
const messageFields = [
  'id',
  'project_id',
  'created_at',
  'sender_type',
  'subject',
  'body',
  'sent_via_email',
] as const;
type Lead = Record<(typeof leadFields)[number], string | null> &
  Record<(typeof scopeFields)[number], string[]>;
type Project = Record<
  Exclude<
    (typeof projectFields)[number],
    'lead_score' | 'project_value_estimate'
  >,
  string | null
> & {
  id: string;
  status: string;
  lead_score: number;
  project_value_estimate: number | null;
  lead: Lead | null;
};
export const projectEmailStatusLabels = {
  accepted: 'Accepted by Resend; delivery not confirmed',
  delivered: 'Accepted by the recipient’s mail server',
  bounced: 'Delivery bounced',
  failed: 'Delivery failed',
  suppressed: 'Suppressed by Resend; not delivered',
  complained: 'Recipient reported this email as spam',
  claimed: 'Send started; outcome not confirmed',
  rejected: 'Send rejected',
  unknown: 'Sending outcome unknown',
  unavailable: 'Email status unavailable',
  not_sent: 'Not sent by email',
  legacy_sent: 'Sent by email; delivery not confirmed',
} as const;

type TransportState = 'accepted' | 'claimed' | 'rejected' | 'unknown';
type EmailStatus = keyof typeof projectEmailStatusLabels;

type Message = {
  id: string;
  created_at: string;
  sender_type: 'admin' | 'client';
  subject: string;
  body: string;
  sent_via_email: boolean;
  emailStatus: EmailStatus | null;
  customerSendEligible: boolean;
};
type History =
  | { kind: 'ok'; messages: Message[]; hasMore: boolean }
  | { kind: 'unavailable' };
type Result =
  | { kind: 'ok'; project: Project; history: History }
  | { kind: 'forbidden' | 'not_found' | 'unavailable' };

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readText<K extends string>(
  data: Record<string, unknown>,
  fields: readonly K[]
) {
  const values = fields.map((key) => [key, data[key]] as const);
  if (values.some(([, field]) => field !== null && typeof field !== 'string'))
    return null;
  return Object.fromEntries(values) as Record<K, string | null>;
}

function decodeLead(value: unknown): Lead | null {
  const row = record(value);
  if (!row) return null;
  const text = readText(row, leadFields);
  if (!text?.id || !uuid.test(text.id)) return null;
  const scope = {} as Record<(typeof scopeFields)[number], string[]>;
  for (const key of scopeFields) {
    const field = row[key];
    if (
      !Array.isArray(field) ||
      !field.every((item) => typeof item === 'string')
    )
      return null;
    scope[key] = field;
  }
  return { ...text, ...scope };
}

function decodeProject(value: unknown, id: string): Project | null {
  const row = record(value);
  if (!row) return null;
  const text = readText(
    row,
    projectFields.filter(
      (key) => key !== 'lead_score' && key !== 'project_value_estimate'
    )
  );
  const { lead_score, project_value_estimate, lead } = row;
  if (
    !text ||
    text.id !== id ||
    !text.status ||
    !Object.hasOwn(choices.status, text.status) ||
    !text.created_at ||
    !Number.isFinite(Date.parse(text.created_at)) ||
    !text.updated_at ||
    !Number.isFinite(Date.parse(text.updated_at)) ||
    typeof lead_score !== 'number' ||
    !Number.isSafeInteger(lead_score) ||
    (project_value_estimate !== null &&
      (typeof project_value_estimate !== 'number' ||
        !Number.isFinite(project_value_estimate)))
  )
    return null;
  const decodedLead = lead === null ? null : decodeLead(lead);
  if (lead !== null && (!decodedLead || decodedLead.id !== text.lead_id))
    return null;
  return {
    ...text,
    id,
    status: text.status,
    lead_score,
    project_value_estimate,
    lead: decodedLead,
  };
}

async function readTransportStates(
  client: ReturnType<typeof getSupabaseServerClient>,
  messages: readonly Message[]
): Promise<Map<string, TransportState> | null> {
  const ids = new Set(
    messages
      .filter((message) => message.sender_type === 'admin')
      .map(({ id }) => id)
  );
  const states = new Map<string, TransportState>();
  if (ids.size === 0) return states;

  try {
    const { data, error } = await client
      .from('project_message_deliveries')
      .select('message_id,state')
      .in('message_id', [...ids])
      .limit(ids.size);
    if (error || !Array.isArray(data) || data.length > ids.size) return null;
    for (const value of data) {
      const row = record(value);
      if (
        !row ||
        typeof row.message_id !== 'string' ||
        !ids.has(row.message_id) ||
        states.has(row.message_id) ||
        (row.state !== 'accepted' &&
          row.state !== 'claimed' &&
          row.state !== 'rejected' &&
          row.state !== 'unknown')
      )
        return null;
      states.set(row.message_id, row.state);
    }
    return states;
  } catch {
    return null;
  }
}

async function readReceiptStates(
  client: ReturnType<typeof getSupabaseServerClient>,
  states: Map<string, TransportState> | null
): Promise<Map<string, ProjectDeliveryReceipt['state']>> {
  const receipts = new Map<string, ProjectDeliveryReceipt['state']>();
  if (!projectMailReceiptsEnabled() || !states) return receipts;
  const accepted = new Set(
    [...states].filter(([, state]) => state === 'accepted').map(([id]) => id)
  );
  if (accepted.size === 0) return receipts;

  try {
    const { data, error } = await client
      .from('project_message_delivery_receipts')
      .select('message_id,state')
      .in('message_id', [...accepted])
      .limit(accepted.size);
    if (error || !Array.isArray(data) || data.length > accepted.size)
      return new Map();
    for (const value of data) {
      const row = record(value);
      if (
        !row ||
        typeof row.message_id !== 'string' ||
        !accepted.has(row.message_id) ||
        receipts.has(row.message_id) ||
        (row.state !== 'delivered' &&
          row.state !== 'bounced' &&
          row.state !== 'failed' &&
          row.state !== 'suppressed' &&
          row.state !== 'complained')
      )
        return new Map();
      receipts.set(row.message_id, row.state);
    }
    return receipts;
  } catch {
    // Provider acceptance remains visible, but does not imply delivery.
    return new Map();
  }
}

async function readHistory(
  client: ReturnType<typeof getSupabaseServerClient>,
  id: string,
  actorId: string,
  leadId: string | null
): Promise<History> {
  const limit = 10;
  const enabled = customerSendEnabled(process.env);
  try {
    const { data, error } = await client
      .from('project_messages')
      .select(
        [
          ...messageFields,
          ...(enabled
            ? ['customer_delivery_eligible', 'draft_admin_id', 'draft_lead_id']
            : []),
        ].join(',')
      )
      .eq('project_id', id)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit + 1);
    if (error || !Array.isArray(data) || data.length > limit + 1)
      return { kind: 'unavailable' };
    const messages: Message[] = [];
    for (const value of data) {
      const row = record(value);
      if (
        !row ||
        row.project_id !== id ||
        typeof row.id !== 'string' ||
        !uuid.test(row.id) ||
        typeof row.created_at !== 'string' ||
        !Number.isFinite(Date.parse(row.created_at)) ||
        (row.sender_type !== 'admin' && row.sender_type !== 'client') ||
        typeof row.subject !== 'string' ||
        typeof row.body !== 'string' ||
        typeof row.sent_via_email !== 'boolean'
      )
        return { kind: 'unavailable' };
      const { created_at, sender_type, subject, body, sent_via_email } = row;
      messages.push({
        id: row.id,
        created_at,
        sender_type,
        subject,
        body,
        sent_via_email,
        emailStatus: null,
        customerSendEligible:
          enabled &&
          row.customer_delivery_eligible === true &&
          row.draft_admin_id === actorId &&
          leadId !== null &&
          row.draft_lead_id === leadId &&
          sender_type === 'admin' &&
          !sent_via_email,
      });
    }
    const visible = messages.slice(0, limit);
    const states = await readTransportStates(client, visible);
    const receipts = await readReceiptStates(client, states);
    for (const message of visible) {
      if (message.sender_type !== 'admin') {
        message.emailStatus = message.sent_via_email ? 'legacy_sent' : null;
      } else {
        message.emailStatus =
          receipts.get(message.id) ??
          states?.get(message.id) ??
          (message.sent_via_email
            ? 'legacy_sent'
            : states === null
              ? 'unavailable'
              : 'not_sent');
      }
    }
    return {
      kind: 'ok',
      messages: visible,
      hasMore: messages.length > limit,
    };
  } catch {
    return { kind: 'unavailable' };
  }
}

/** Server-rendered, role-checked read; never creates a project or sends a message. */
export async function readProjectDetail(
  admin: AdminSession | null | undefined,
  input?: string
): Promise<Result> {
  if (admin?.role !== 'admin' || !admin.user?.id) return { kind: 'forbidden' };
  if (!input || !uuid.test(input)) return { kind: 'not_found' };
  if (process.env.SUPABASE_MOCK_MODE === 'true') return { kind: 'unavailable' };
  const id = input.toLowerCase();
  try {
    const client = getSupabaseServerClient();
    const { data, error } = await client
      .from('projects')
      .select(
        projectFields.join(',') +
          ',lead:project_leads!projects_lead_id_fkey(' +
          [...leadFields, ...scopeFields].join(',') +
          ')'
      )
      .eq('id', id)
      .limit(1);
    if (error || !Array.isArray(data)) return { kind: 'unavailable' };
    if (!data.length) return { kind: 'not_found' };
    const project = decodeProject(data[0], id);
    if (!project || data.length !== 1) return { kind: 'unavailable' };
    return {
      kind: 'ok',
      project,
      history: await readHistory(client, id, admin.user.id, project.lead_id),
    };
  } catch {
    return { kind: 'unavailable' };
  }
}
