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
  rawReference: string | null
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
      .limit(reference ? 1 : INBOX_LIMIT);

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
