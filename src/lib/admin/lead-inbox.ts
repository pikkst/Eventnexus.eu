import type { AdminSession } from '../auth/session';
import { getSupabaseServerClient } from '../supabase/server';

const INBOX_COLUMNS = 'id,created_at,status,project_title';
export const INBOX_LIMIT = 25;
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

interface InboxLead {
  id: string;
  created_at: string;
  status: string;
  project_title: string | null;
}

type InboxResult =
  | { kind: 'ok'; reference: string; leads: InboxLead[] }
  | { kind: 'forbidden' }
  | { kind: 'invalid_reference' }
  | { kind: 'unavailable' };

function isInboxLead(value: unknown): value is InboxLead {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<InboxLead>;
  return (
    typeof row.id === 'string' &&
    UUID.test(row.id) &&
    typeof row.created_at === 'string' &&
    Number.isFinite(Date.parse(row.created_at)) &&
    typeof row.status === 'string' &&
    (row.project_title === null || typeof row.project_title === 'string')
  );
}

/** Read the original intake rows only after server-side role resolution. */
export async function readLeadInbox(
  admin: AdminSession | null | undefined,
  rawReference: string | null,
  limit = INBOX_LIMIT
): Promise<InboxResult> {
  if (admin?.role !== 'admin' || !admin.user?.id) return { kind: 'forbidden' };

  const reference = rawReference?.trim() || '';
  if (reference && !UUID.test(reference)) return { kind: 'invalid_reference' };

  // A mocked client must never make an enabled inbox look genuinely empty.
  if (process.env.SUPABASE_MOCK_MODE === 'true') {
    return { kind: 'unavailable' };
  }

  try {
    let query = getSupabaseServerClient()
      .from('project_leads')
      .select(INBOX_COLUMNS);
    if (reference) query = query.eq('id', reference.toLowerCase());

    const { data, error } = await query
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(reference ? 1 : Math.min(INBOX_LIMIT, limit));

    if (error || !Array.isArray(data) || !data.every(isInboxLead)) {
      return { kind: 'unavailable' };
    }

    return {
      kind: 'ok',
      reference,
      leads: data.map(({ id, created_at, status, project_title }) => ({
        id,
        created_at,
        status,
        project_title,
      })),
    };
  } catch {
    return { kind: 'unavailable' };
  }
}

const DETAIL_TEXT_FIELDS = [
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
  'extra_notes',
] as const;
const DETAIL_LIST_FIELDS = [
  'required_features',
  'technical_needs',
  'integrations',
] as const;
const DETAIL_COLUMNS = [
  INBOX_COLUMNS,
  ...DETAIL_TEXT_FIELDS,
  ...DETAIL_LIST_FIELDS,
].join(',');

type DetailLead = InboxLead &
  Record<(typeof DETAIL_TEXT_FIELDS)[number], string | null> &
  Record<(typeof DETAIL_LIST_FIELDS)[number], string[]>;

type DetailResult =
  | { kind: 'ok'; lead: DetailLead }
  | { kind: 'forbidden' | 'invalid_reference' | 'not_found' | 'unavailable' };

/** Read one matching inquiry, never add contact fields to the inbox list. */
export async function readLeadDetail(
  admin: AdminSession | null | undefined,
  rawReference: string | undefined
): Promise<DetailResult> {
  if (admin?.role !== 'admin' || !admin.user?.id) return { kind: 'forbidden' };
  const id = rawReference?.trim().toLowerCase();
  if (!id || !UUID.test(id)) return { kind: 'invalid_reference' };
  if (process.env.SUPABASE_MOCK_MODE === 'true') return { kind: 'unavailable' };

  try {
    const { data, error } = await getSupabaseServerClient()
      .from('project_leads')
      .select(DETAIL_COLUMNS)
      .eq('id', id)
      .limit(1);
    if (error || !Array.isArray(data)) return { kind: 'unavailable' };
    if (data.length === 0) return { kind: 'not_found' };
    const [row]: unknown[] = data;
    if (data.length !== 1 || !isInboxLead(row) || row.id.toLowerCase() !== id) {
      return { kind: 'unavailable' };
    }

    const fields = row as unknown as Record<string, unknown>;
    const textEntries = DETAIL_TEXT_FIELDS.map(
      (key) => [key, fields[key]] as const
    );
    const listEntries = DETAIL_LIST_FIELDS.map(
      (key) => [key, fields[key]] as const
    );
    if (
      textEntries.some(
        ([, value]) => value !== null && typeof value !== 'string'
      ) ||
      listEntries.some(
        ([, value]) =>
          value !== null &&
          (!Array.isArray(value) ||
            !value.every((item) => typeof item === 'string'))
      )
    )
      return { kind: 'unavailable' };

    const { created_at, status, project_title } = row;
    return {
      kind: 'ok',
      lead: {
        id,
        created_at,
        status,
        project_title,
        ...(Object.fromEntries(textEntries) as Record<
          (typeof DETAIL_TEXT_FIELDS)[number],
          string | null
        >),
        ...(Object.fromEntries(
          listEntries.map(([key, value]) => [key, value ?? []])
        ) as Record<(typeof DETAIL_LIST_FIELDS)[number], string[]>),
      },
    };
  } catch {
    return { kind: 'unavailable' };
  }
}
