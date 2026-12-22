import type { AdminSession } from '../auth/session';
import { getSupabaseServerClient } from '../supabase/server';

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
export const trackingFields = [
  'revision',
  'adminNotes',
  'leadScore',
  'nextAction',
  'followUpDate',
  'assignedAdminId',
  'projectValueEstimate',
] as const;
const dateOnly = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  value >= '2000-01-01' &&
  value <= '2100-12-31' &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;

export function parseTracking(fields: URLSearchParams) {
  if (
    [...fields.keys()].some(
      (k) => !(trackingFields as readonly string[]).includes(k)
    ) ||
    trackingFields.some((k) => fields.getAll(k).length !== 1)
  )
    return null;
  const revision = fields.get('revision')!;
  const score = fields.get('leadScore')!;
  const notes = fields.get('adminNotes')!.trim();
  const next = fields.get('nextAction')!.trim();
  const date = fields.get('followUpDate')!;
  const assignee = fields.get('assignedAdminId')!.trim().toLowerCase();
  const value = fields.get('projectValueEstimate')!.trim();
  if (
    !/^(0|[1-9]\d{0,8})$/.test(revision) ||
    !/^(0|[1-9]\d{0,2})$/.test(score) ||
    Number(score) > 100 ||
    Array.from(notes).length > 4000 ||
    Array.from(next).length > 500 ||
    /\x00/u.test(notes + next) ||
    (date && !dateOnly(date)) ||
    (assignee && !uuid.test(assignee)) ||
    (value && !/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/.test(value))
  )
    return null;
  return {
    p_expected_revision: Number(revision),
    p_admin_notes: notes || null,
    p_lead_score: Number(score),
    p_next_action: next || null,
    p_follow_up_date: date || null,
    p_assigned_admin_id: assignee || null,
    p_project_value_estimate: value || null,
  };
}
export type TrackingPanel = {
  tracking_revision: number;
  admin_notes: string | null;
  lead_score: number;
  next_action: string | null;
  follow_up_date: string | null;
  assigned_admin_id: string | null;
  project_value_estimate: number | null;
};
export async function readProjectTracking(
  admin: AdminSession | null | undefined,
  id: string
): Promise<TrackingPanel | null> {
  if (
    admin?.role !== 'admin' ||
    !admin.user?.id ||
    !uuid.test(id) ||
    process.env.SUPABASE_MOCK_MODE === 'true'
  )
    return null;
  try {
    const { data, error } = await getSupabaseServerClient()
      .from('projects')
      .select(
        'id,tracking_revision,admin_notes,lead_score,next_action,follow_up_date,assigned_admin_id,project_value_estimate'
      )
      .eq('id', id)
      .limit(1);
    const row = Array.isArray(data) && data.length === 1 ? data[0] : null;
    if (
      error ||
      !row ||
      row.id !== id ||
      !Number.isSafeInteger(row.tracking_revision) ||
      row.tracking_revision < 0 ||
      !Number.isSafeInteger(row.lead_score) ||
      row.lead_score < 0 ||
      row.lead_score > 100 ||
      (row.admin_notes !== null &&
        (typeof row.admin_notes !== 'string' ||
          Array.from(row.admin_notes).length > 4000)) ||
      (row.next_action !== null &&
        (typeof row.next_action !== 'string' ||
          Array.from(row.next_action).length > 500)) ||
      (row.follow_up_date !== null &&
        (typeof row.follow_up_date !== 'string' ||
          !dateOnly(row.follow_up_date))) ||
      (row.assigned_admin_id !== null &&
        (typeof row.assigned_admin_id !== 'string' ||
          !uuid.test(row.assigned_admin_id))) ||
      (row.project_value_estimate !== null &&
        (typeof row.project_value_estimate !== 'number' ||
          !Number.isFinite(row.project_value_estimate) ||
          row.project_value_estimate < 0 ||
          row.project_value_estimate > 9999999999.99))
    )
      return null;
    return row;
  } catch {
    return null;
  }
}
export const trackingMessages = {
  ok: 'Project tracking saved.',
  stale:
    'Another administrator changed these fields. Review the current values before saving again.',
  invalid: 'Check the tracking fields and try again.',
  invalid_assignee: 'Assign only an existing administrator.',
  unavailable:
    'Tracking changes could not be saved. Check the current values before retrying.',
} as const;
export async function updateProjectTracking(
  admin: AdminSession | null | undefined,
  id: string,
  fields: URLSearchParams
) {
  if (admin?.role !== 'admin' || !admin.user?.id) return 'forbidden';
  if (!uuid.test(id)) return 'not_found';
  const parsed = parseTracking(fields);
  if (!parsed) return 'invalid';
  if (process.env.SUPABASE_MOCK_MODE === 'true') return 'unavailable';
  try {
    const db = getSupabaseServerClient();
    if (!('rpc' in db)) return 'unavailable';
    const { data, error } = await db.rpc('update_project_tracking', {
      p_project_id: id,
      p_actor_id: admin.user.id,
      ...parsed,
    });
    if (error || !data || typeof data.kind !== 'string') return 'unavailable';
    if (data.kind === 'ok')
      return data.revision === parsed.p_expected_revision + 1
        ? 'ok'
        : 'unavailable';
    if (
      data.kind === 'forbidden' ||
      data.kind === 'not_found' ||
      Object.hasOwn(trackingMessages, data.kind)
    )
      return data.kind as
        keyof typeof trackingMessages | 'forbidden' | 'not_found';
    return 'unavailable';
  } catch {
    return 'unavailable';
  }
}
