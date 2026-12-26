import type { AdminSession } from '../auth/session';
import { getSupabaseServerClient } from '../supabase/server';

const INBOX_COLUMNS = 'id,created_at,status,project_title';
export const INBOX_LIMIT = 25;
const MAX_INBOX_PAGE = 500;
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

/** Shared minimal projection; called only after verified server-side admin role. */
async function readInboxRows(
  reference: string,
  count: number,
  offset?: number
): Promise<InboxLead[] | null> {
  // A mocked client must never make an enabled inbox look genuinely empty.
  if (process.env.SUPABASE_MOCK_MODE === 'true') return null;
  try {
    let query = getSupabaseServerClient()
      .from('project_leads')
      .select(INBOX_COLUMNS);
    if (reference) query = query.eq('id', reference.toLowerCase());
    query = query
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });
    const { data, error } = await (offset === undefined
      ? query.limit(count)
      : query.range(offset, offset + count - 1));
    if (
      error ||
      !Array.isArray(data) ||
      data.length > count ||
      !data.every(isInboxLead)
    )
      return null;

    // Preserve database pagination order. Reject duplicate IDs, wrong lookup
    // identity and obviously disordered pages, rather than reordering results.
    const seen = new Set<string>();
    for (let i = 0; i < data.length; i++) {
      const row = data[i];
      const id = row.id.toLowerCase();
      const previous = data[i - 1];
      if (seen.has(id) || (reference && id !== reference.toLowerCase()))
        return null;
      if (
        previous &&
        (Date.parse(previous.created_at) < Date.parse(row.created_at) ||
          (previous.created_at === row.created_at &&
            previous.id.toLowerCase() <= id))
      )
        return null;
      seen.add(id);
    }
    return data.map(({ id, created_at, status, project_title }) => ({
      id,
      created_at,
      status,
      project_title,
    }));
  } catch {
    return null;
  }
}

/** Existing bounded recent/dashboard read (no pagination lookahead). */
export async function readLeadInbox(
  admin: AdminSession | null | undefined,
  rawReference: string | null,
  limit = INBOX_LIMIT
): Promise<InboxResult> {
  if (admin?.role !== 'admin' || !admin.user?.id) return { kind: 'forbidden' };

  const reference = rawReference?.trim() || '';
  if (reference && !UUID.test(reference)) return { kind: 'invalid_reference' };
  const count = reference ? 1 : Math.min(INBOX_LIMIT, limit);
  if (!Number.isSafeInteger(count) || count < 1) return { kind: 'unavailable' };
  const leads = await readInboxRows(reference, count);
  return leads === null
    ? { kind: 'unavailable' }
    : { kind: 'ok', reference, leads };
}

type InboxPageResult =
  | {
      kind: 'ok';
      reference: string;
      leads: InboxLead[];
      page: number;
      hasNext: boolean;
      atLimit: boolean;
    }
  | Exclude<InboxResult, { kind: 'ok' }>
  | { kind: 'invalid_page' };

/** Paginated inquiry list driven only by validated server-side URL parameters. */
export async function readLeadInboxPage(
  admin: AdminSession | null | undefined,
  params: URLSearchParams
): Promise<InboxPageResult> {
  if (admin?.role !== 'admin' || !admin.user?.id) return { kind: 'forbidden' };
  if (params.getAll('reference').length > 1)
    return { kind: 'invalid_reference' };
  if (params.getAll('page').length > 1) return { kind: 'invalid_page' };
  const reference = params.get('reference')?.trim() || '';
  if (reference && !UUID.test(reference)) return { kind: 'invalid_reference' };
  const code = params.get('page');
  if (code !== null && !/^[1-9]\d{0,2}$/.test(code))
    return { kind: 'invalid_page' };
  const page = code === null ? 1 : Number(code);
  if (page > MAX_INBOX_PAGE || (reference && page !== 1))
    return { kind: 'invalid_page' };

  if (reference) {
    const result = await readLeadInbox(admin, reference);
    return result.kind === 'ok'
      ? { ...result, page: 1, hasNext: false, atLimit: false }
      : result;
  }

  const rows = await readInboxRows(
    '',
    INBOX_LIMIT + 1,
    (page - 1) * INBOX_LIMIT
  );
  if (rows === null) return { kind: 'unavailable' };
  return {
    kind: 'ok',
    reference: '',
    leads: rows.slice(0, INBOX_LIMIT),
    page,
    hasNext: rows.length > INBOX_LIMIT && page < MAX_INBOX_PAGE,
    atLimit: rows.length > INBOX_LIMIT && page === MAX_INBOX_PAGE,
  };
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
