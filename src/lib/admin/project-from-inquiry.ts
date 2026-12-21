import type { AdminSession } from '../auth/session';
import { getSupabaseServerClient } from '../supabase/server';

const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

type Result =
  | { kind: 'ok'; projectId: string }
  | { kind: 'forbidden' | 'not_found' | 'unavailable' };

export async function createOrOpenProject(
  admin: AdminSession | null | undefined,
  reference: string | undefined
): Promise<Result> {
  if (admin?.role !== 'admin' || !admin.user?.id) return { kind: 'forbidden' };
  if (!reference || !UUID.test(reference)) return { kind: 'not_found' };
  if (process.env.SUPABASE_MOCK_MODE === 'true') return { kind: 'unavailable' };

  const leadId = reference.toLowerCase();
  try {
    const db = getSupabaseServerClient();
    // The existing unique lead_id constraint serializes conflicting inserts.
    // On a uniqueness conflict, only read the existing project; never update it.
    const { error } = await db.from('projects').insert({ lead_id: leadId });
    if (error?.code === '23503') return { kind: 'not_found' };
    if (error && error.code !== '23505') return { kind: 'unavailable' };

    // A separate read sees the winning row even after a concurrent insert.
    const result = await db
      .from('projects')
      .select('id,lead_id')
      .eq('lead_id', leadId)
      .limit(2);
    const row =
      Array.isArray(result.data) && result.data.length === 1
        ? result.data[0]
        : null;
    if (
      result.error ||
      row?.lead_id !== leadId ||
      typeof row.id !== 'string' ||
      !UUID.test(row.id)
    )
      return { kind: 'unavailable' };
    return { kind: 'ok', projectId: row.id };
  } catch {
    return { kind: 'unavailable' };
  }
}
