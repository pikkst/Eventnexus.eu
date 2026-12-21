import type { AdminSession } from '../auth/session';
import { getSupabaseServerClient } from '../supabase/server';
import {
  assessProjectStatusChange,
  isProjectStatus,
  type ProjectStatus,
} from './project-status';

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export type StatusEvent = {
  revision: number;
  from_status: ProjectStatus;
  to_status: ProjectStatus;
  admin_user_id: string;
  changed_at: string;
  reason: string | null;
  archive_override: boolean;
};

function isEvent(row: unknown): row is StatusEvent {
  if (!row || typeof row !== 'object') return false;
  const e = row as Record<string, unknown>;
  return (
    Number.isSafeInteger(e.revision) &&
    isProjectStatus(e.from_status) &&
    isProjectStatus(e.to_status) &&
    typeof e.admin_user_id === 'string' &&
    uuid.test(e.admin_user_id) &&
    typeof e.changed_at === 'string' &&
    Number.isFinite(Date.parse(e.changed_at)) &&
    (e.reason === null || typeof e.reason === 'string') &&
    typeof e.archive_override === 'boolean'
  );
}

export async function readProjectStatusPanel(
  admin: AdminSession | null | undefined,
  id: string
) {
  if (
    admin?.role !== 'admin' ||
    !admin.user?.id ||
    !uuid.test(id) ||
    process.env.SUPABASE_MOCK_MODE === 'true'
  )
    return null;
  try {
    const db = getSupabaseServerClient();
    const [project, audit] = await Promise.all([
      db
        .from('projects')
        .select('id,status,status_revision')
        .eq('id', id)
        .limit(1),
      db
        .from('project_status_events')
        .select(
          'revision,from_status,to_status,admin_user_id,changed_at,reason,archive_override'
        )
        .eq('project_id', id)
        .order('revision', { ascending: false })
        .limit(11),
    ]);
    const row = Array.isArray(project.data) ? project.data[0] : null;
    if (
      project.error ||
      !Array.isArray(project.data) ||
      project.data.length !== 1 ||
      row?.id !== id ||
      !isProjectStatus(row.status) ||
      !Number.isSafeInteger(row.status_revision) ||
      row.status_revision < 0 ||
      audit.error ||
      !Array.isArray(audit.data) ||
      !audit.data.every(isEvent)
    )
      return null;
    return {
      status: row.status,
      revision: Number(row.status_revision),
      events: (audit.data as StatusEvent[]).slice(0, 10),
      hasMore: audit.data.length > 10,
    };
  } catch {
    return null;
  }
}

export const statusMessages = {
  stale:
    'This project changed since you opened it. Review the current status and try again.',
  invalid_transition: 'This status change is not allowed.',
  confirmation_required: 'Confirm the terminal status change before saving.',
  note_required: 'Add a reason before returning a delivered project to work.',
  invalid_note: 'Use a reason of at most 1,000 characters.',
  unavailable:
    'The status change could not be saved. Check the latest status and try again.',
} as const;

export async function changeProjectStatus(
  admin: AdminSession | null | undefined,
  id: string,
  fields: URLSearchParams
) {
  if (admin?.role !== 'admin' || !admin.user?.id) return 'forbidden';
  if (!uuid.test(id)) return 'not_found';
  if (process.env.SUPABASE_MOCK_MODE === 'true') return 'unavailable';
  const revision = fields.get('revision') ?? '';
  if (!/^(0|[1-9]\d{0,8})$/.test(revision)) return 'invalid_transition';
  const decision = assessProjectStatusChange({
    from: fields.get('from'),
    to: fields.get('to'),
    confirmed: fields.get('confirmed') === 'yes',
    archiveOverride: fields.get('archiveOverride') === 'yes',
    note: fields.get('reason'),
  });
  if (decision.kind !== 'allowed')
    return decision.kind === 'invalid_status'
      ? 'invalid_transition'
      : decision.kind;
  try {
    const db = getSupabaseServerClient();
    if (!('rpc' in db)) return 'unavailable';
    const { data, error } = await db.rpc('change_project_status', {
      p_project_id: id,
      p_expected_revision: Number(revision),
      p_target: decision.to,
      p_admin_user_id: admin.user.id,
      p_confirmed: fields.get('confirmed') === 'yes',
      p_archive_override: decision.override,
      p_reason: decision.note,
    });
    if (error || !data || typeof data.kind !== 'string') return 'unavailable';
    if (data.kind === 'ok')
      return data.status === decision.to &&
        data.revision === Number(revision) + 1
        ? 'ok'
        : 'unavailable';
    if (
      data.kind === 'forbidden' ||
      data.kind === 'not_found' ||
      Object.hasOwn(statusMessages, data.kind)
    )
      return data.kind as
        keyof typeof statusMessages | 'forbidden' | 'not_found';
    return 'unavailable';
  } catch {
    return 'unavailable';
  }
}
