import type { AdminSession } from '../auth/session';
import { getSupabaseServerClient } from '../supabase/server';
import { INBOX_LIMIT } from './lead-inbox';

const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

type ProjectLinksResult =
  | { kind: 'ok'; links: ReadonlyMap<string, string> }
  | { kind: 'forbidden' | 'unavailable' };

/**
 * Read only the project association of already-visible inquiries. A positive
 * result describes this query's observation, not a reservation or write grant.
 * The existing unique projects.lead_id constraint remains the creation guard.
 */
export async function readInquiryProjectLinks(
  admin: AdminSession | null | undefined,
  leadIds: readonly string[]
): Promise<ProjectLinksResult> {
  if (admin?.role !== 'admin' || !admin.user?.id) return { kind: 'forbidden' };
  if (
    !Array.isArray(leadIds) ||
    leadIds.length > INBOX_LIMIT ||
    !Array.from(leadIds).every((id) => typeof id === 'string' && UUID.test(id))
  )
    return { kind: 'unavailable' };
  const ids = leadIds.map((id) => id.toLowerCase());
  const requested = new Set(ids);
  if (requested.size !== ids.length) return { kind: 'unavailable' };
  if (ids.length === 0) return { kind: 'ok', links: new Map() };
  if (process.env.SUPABASE_MOCK_MODE === 'true') return { kind: 'unavailable' };

  try {
    const { data, error } = await getSupabaseServerClient()
      .from('projects')
      .select('id,lead_id')
      .in('lead_id', ids)
      .limit(ids.length + 1);
    if (error || !Array.isArray(data) || data.length > ids.length)
      return { kind: 'unavailable' };
    const links = new Map<string, string>();
    const projectIds = new Set<string>();
    for (const row of data) {
      if (
        !row ||
        typeof row.id !== 'string' ||
        !UUID.test(row.id) ||
        typeof row.lead_id !== 'string' ||
        !UUID.test(row.lead_id)
      )
        return { kind: 'unavailable' };
      const leadId = row.lead_id.toLowerCase();
      const projectId = row.id.toLowerCase();
      if (
        !requested.has(leadId) ||
        links.has(leadId) ||
        projectIds.has(projectId)
      )
        return { kind: 'unavailable' };
      links.set(leadId, projectId);
      projectIds.add(projectId);
    }
    return { kind: 'ok', links };
  } catch {
    return { kind: 'unavailable' };
  }
}
