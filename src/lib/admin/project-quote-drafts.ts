import type { AdminSession } from '../auth/session';
import { getSupabaseServerClient } from '../supabase/server';

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
type Env = Record<string, string | undefined>;
type Version = { version: number; total: string; recordedAt: string };
export type QuoteDraftPanel =
  | {
      kind: 'ok';
      history: Version[];
      hasMore: boolean;
      latestScope: string | null;
    }
  | { kind: 'unavailable' | 'forbidden' | 'not_found' };
const unavailable = (): QuoteDraftPanel => ({ kind: 'unavailable' });

export function quoteDraftReadEnabled(env: Env) {
  return (
    env.EVENTNEXUS_PROJECT_QUOTE_READ_ENABLED === 'true' &&
    env.SUPABASE_MOCK_MODE !== 'true'
  );
}

function exactKeys(
  value: unknown,
  keys: string[]
): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

export function decodeQuoteDraftPanel(value: unknown): QuoteDraftPanel {
  if (exactKeys(value, ['kind'])) {
    if (value.kind === 'forbidden' || value.kind === 'not_found')
      return { kind: value.kind };
    return unavailable();
  }
  if (
    !exactKeys(value, ['kind', 'history', 'hasMore', 'latestScope']) ||
    value.kind !== 'ok' ||
    typeof value.hasMore !== 'boolean' ||
    !Array.isArray(value.history) ||
    value.history.length > 10 ||
    (value.hasMore && value.history.length !== 10)
  )
    return unavailable();
  const scope = value.latestScope;
  if (
    scope !== null &&
    (typeof scope !== 'string' ||
      !scope.trim() ||
      Array.from(scope).length > 4000)
  )
    return unavailable();
  if ((value.history.length === 0) !== (scope === null)) return unavailable();
  let previous = 10001;
  const history: Version[] = [];
  for (const row of value.history) {
    if (
      !exactKeys(row, ['version', 'totalMinor', 'recordedAt']) ||
      typeof row.version !== 'number' ||
      !Number.isSafeInteger(row.version) ||
      row.version < 1 ||
      row.version >= previous ||
      typeof row.totalMinor !== 'string' ||
      !/^[1-9][0-9]{0,11}$/.test(row.totalMinor) ||
      typeof row.recordedAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(row.recordedAt) ||
      !Number.isFinite(Date.parse(row.recordedAt)) ||
      new Date(row.recordedAt).toISOString() !== row.recordedAt
    )
      return unavailable();
    const cents = BigInt(row.totalMinor);
    previous = row.version;
    history.push({
      version: row.version,
      total: `€${new Intl.NumberFormat('en-IE').format(cents / 100n)}.${String(cents % 100n).padStart(2, '0')}`,
      recordedAt:
        new Intl.DateTimeFormat('en-GB', {
          dateStyle: 'medium',
          timeStyle: 'short',
          timeZone: 'Europe/Tallinn',
        }).format(new Date(row.recordedAt)) + ' (Tallinn)',
    });
  }
  return { kind: 'ok', history, hasMore: value.hasMore, latestScope: scope };
}

/** Existing admin middleware owns real Auth verification and refresh cookies.
 * Only call from server rendering, never client hydration. The RPC independently
 * rechecks role and exact current lead in the same statement as quote data.
 */
export async function readProjectQuoteDrafts(
  admin: AdminSession | null | undefined,
  projectId: string,
  leadId: string | null
): Promise<QuoteDraftPanel | null> {
  if (!quoteDraftReadEnabled(process.env)) return null;
  if (admin?.role !== 'admin' || !uuid.test(admin.user?.id ?? ''))
    return { kind: 'forbidden' };
  if (!uuid.test(projectId) || !leadId || !uuid.test(leadId))
    return unavailable();
  try {
    const db = getSupabaseServerClient();
    if (!('rpc' in db)) return unavailable();
    const { data, error } = await db.rpc('read_project_quote_drafts', {
      p_actor_id: admin.user.id,
      p_project_id: projectId,
      p_expected_lead_id: leadId,
    });
    return error ? unavailable() : decodeQuoteDraftPanel(data);
  } catch {
    return unavailable();
  }
}
