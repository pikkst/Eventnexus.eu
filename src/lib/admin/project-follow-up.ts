import type { AdminSession } from '../auth/session';
import { getSupabaseServerClient } from '../supabase/server';

const DISPLAY_LIMIT = 5;
const WINDOW_DAYS = 7;
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export const FOLLOW_UP_STATUSES = [
  'new',
  'reviewed',
  'accepted',
  'in_progress',
  'awaiting_client_input',
  'delivered',
  'blocked',
  'on_hold',
] as const;
type FollowUpStatus = (typeof FOLLOW_UP_STATUSES)[number];
export type FollowUpBucket = 'overdue' | 'upcoming';
type FollowUpRow = {
  id: string;
  status: FollowUpStatus;
  title: string | null;
  nextAction: string | null;
  dueDate: string;
};
type FollowUpResult =
  | { kind: 'unavailable' }
  | { kind: 'ok'; rows: FollowUpRow[]; hasMore: boolean };
const unavailable = { kind: 'unavailable' } as const;

const calendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Tallinn',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const dateOnly = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  value >= '2000-01-01' &&
  value <= '2100-12-31' &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;

/** Compare civil DATE values, never UTC-midnight timestamps or 24-hour durations. */
export function followUpWindow(now: Date) {
  if (!Number.isFinite(now.getTime())) return null;
  const parts = calendar.formatToParts(now);
  const get = (kind: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === kind)?.value;
  const today = `${get('year')}-${get('month')}-${get('day')}`;
  if (!dateOnly(today)) return null;
  const end = new Date(today + 'T00:00:00Z');
  end.setUTCDate(end.getUTCDate() + WINDOW_DAYS);
  const through = end.toISOString().slice(0, 10);
  return dateOnly(through) ? { today, through } : null;
}

export type CalendarWindow = NonNullable<ReturnType<typeof followUpWindow>>;

/** Shared date/status contract for dashboard and paginated board drilldown. */
export function matchesFollowUp(
  status: unknown,
  dueDate: unknown,
  bucket: FollowUpBucket,
  { today, through }: CalendarWindow
): dueDate is string {
  return (
    FOLLOW_UP_STATUSES.includes(status as FollowUpStatus) &&
    typeof dueDate === 'string' &&
    dateOnly(dueDate) &&
    (bucket === 'overdue'
      ? dueDate < today
      : dueDate >= today && dueDate <= through)
  );
}

function decode(
  input: unknown,
  bucket: FollowUpBucket,
  window: CalendarWindow
): FollowUpRow | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const row = input as Record<string, unknown>;
  if (
    typeof row.id !== 'string' ||
    !UUID.test(row.id) ||
    !matchesFollowUp(row.status, row.follow_up_date, bucket, window) ||
    (row.next_action !== null &&
      (typeof row.next_action !== 'string' ||
        Array.from(row.next_action).length > 500)) ||
    (row.lead !== null &&
      (!row.lead || typeof row.lead !== 'object' || Array.isArray(row.lead)))
  )
    return null;

  const lead = row.lead as Record<string, unknown> | null;
  if (
    lead &&
    lead.project_title !== null &&
    typeof lead.project_title !== 'string'
  )
    return null;

  return {
    id: row.id,
    status: row.status as FollowUpStatus,
    title: (lead?.project_title as string | null) ?? null,
    nextAction: row.next_action as string | null,
    dueDate: row.follow_up_date,
  };
}

async function readBucket(
  bucket: FollowUpBucket,
  window: CalendarWindow
): Promise<FollowUpResult> {
  try {
    let query = getSupabaseServerClient()
      .from('projects')
      .select(
        'id,status,follow_up_date,next_action,lead:project_leads!projects_lead_id_fkey(project_title)'
      )
      .in('status', [...FOLLOW_UP_STATUSES]);
    query =
      bucket === 'overdue'
        ? query.lt('follow_up_date', window.today)
        : query
            .gte('follow_up_date', window.today)
            .lte('follow_up_date', window.through);
    const { data, error } = await query
      .order('follow_up_date', { ascending: true })
      .order('id', { ascending: true })
      .limit(DISPLAY_LIMIT + 1);
    if (error || !Array.isArray(data) || data.length > DISPLAY_LIMIT + 1)
      return unavailable;

    const rows: FollowUpRow[] = [];
    const seen = new Set<string>();
    for (const raw of data) {
      const row = decode(raw, bucket, window);
      if (!row || seen.has(row.id.toLowerCase())) return unavailable;
      seen.add(row.id.toLowerCase());
      rows.push(row);
    }
    rows.sort(
      (a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id)
    );
    return {
      kind: 'ok',
      rows: rows.slice(0, DISPLAY_LIMIT),
      hasMore: rows.length > DISPLAY_LIMIT,
    };
  } catch {
    return unavailable;
  }
}

/** Server-only, read-only projection of existing administrator tracking fields. */
export async function readProjectFollowUps(
  admin: AdminSession | null | undefined,
  now = new Date()
) {
  const window = followUpWindow(now);
  if (
    !window ||
    admin?.role !== 'admin' ||
    !admin.user?.id ||
    process.env.SUPABASE_MOCK_MODE === 'true'
  )
    return { today: null, overdue: unavailable, upcoming: unavailable };

  const [overdue, upcoming] = await Promise.all([
    readBucket('overdue', window),
    readBucket('upcoming', window),
  ]);
  // Separate bounded reads are not a transactional snapshot. If a tracking edit
  // moved a project between buckets while loading, do not show conflicting dates.
  if (overdue.kind === 'ok' && upcoming.kind === 'ok') {
    const ids = new Set(overdue.rows.map((row) => row.id.toLowerCase()));
    if (upcoming.rows.some((row) => ids.has(row.id.toLowerCase())))
      return {
        today: window.today,
        overdue: unavailable,
        upcoming: unavailable,
      };
  }
  return { today: window.today, overdue, upcoming };
}
