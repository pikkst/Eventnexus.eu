import type { AdminSession } from '../auth/session';
import { getSupabaseServerClient } from '../supabase/server';
import {
  FOLLOW_UP_STATUSES,
  followUpWindow,
  matchesFollowUp,
  type CalendarWindow,
  type FollowUpBucket,
} from './project-follow-up';

export const BOARD_PAGE_SIZE = 25;
const MAX_PAGE = 500;
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export const choices = {
  status: {
    new: 'New',
    reviewed: 'Reviewed',
    accepted: 'Accepted',
    in_progress: 'In progress',
    awaiting_client_input: 'Awaiting client input',
    delivered: 'Delivered',
    completed: 'Completed',
    blocked: 'Blocked',
    on_hold: 'On hold',
    archived: 'Archived',
    rejected: 'Rejected',
  },
  type: {
    company_website: 'Company website',
    landing_page: 'Landing page',
    saas_platform: 'SaaS platform',
    customer_portal: 'Customer portal',
    booking_request_platform: 'Booking platform',
    internal_business_tool: 'Internal business tool',
    admin_dashboard: 'Admin dashboard',
    ecommerce_payment_service: 'E-commerce or payments',
    ai_workflow_tool: 'AI workflow tool',
    automation_integration: 'Automation or integration',
    not_sure_yet: 'Not sure yet',
    other: 'Other',
  },
  timeline: {
    asap: 'As soon as possible',
    '2_4_weeks': '2–4 weeks',
    '1_2_months': '1–2 months',
    '3_6_months': '3–6 months',
    flexible: 'Flexible',
    exploring: 'Just exploring',
  },
  budget: {
    under_500: 'Under €500',
    '500_1500': '€500–1,500',
    '1500_3000': '€1,500–3,000',
    '3000_7500': '€3,000–7,500',
    '7500_15000': '€7,500–15,000',
    '15000_plus': '€15,000+',
    not_sure_yet: 'Not sure yet',
  },
  follow_up: {
    overdue: 'Overdue',
    upcoming: 'Today and next 7 days',
  },
} as const;

export type FilterKey = keyof typeof choices;
type Filters = Record<FilterKey | 'from' | 'to', string> & { page: number };
export const filterLabels: Record<FilterKey, string> = {
  status: 'Status',
  type: 'Project type',
  timeline: 'Timeline',
  budget: 'Budget',
  follow_up: 'Follow-up date',
};

export interface BoardRow {
  id: string;
  leadId: string | null;
  title: string | null;
  leadName: string | null;
  type: string | null;
  timeline: string | null;
  budget: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
  followUpDate?: string;
}

type Failure = {
  kind: 'forbidden' | 'invalid_filters' | 'unavailable' | 'not_found';
};
export type BoardResult =
  | Failure
  | { kind: 'ok'; rows: BoardRow[]; filters: Filters; hasNext: boolean };
const embeddedColumns =
  'id,project_title,full_name,project_type,timeline,budget_range';
const baseColumns = 'id,lead_id,status,created_at,updated_at';
const leadRelation = 'project_leads!projects_lead_id_fkey';
const isAdmin = (admin?: AdminSession | null) =>
  admin?.role === 'admin' && Boolean(admin.user?.id);

function day(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
    ? date
    : null;
}

export function parseBoardFilters(params: URLSearchParams): Filters | null {
  const keys = [
    'status',
    'type',
    'timeline',
    'budget',
    'follow_up',
    'from',
    'to',
    'page',
  ] as const;
  if (keys.some((key) => params.getAll(key).length > 1)) return null;
  const [status, type, timeline, budget, follow_up, from, to, pageCode] =
    keys.map((key) => params.get(key) ?? '');
  const filterValues = { status, type, timeline, budget, follow_up };
  if (
    (Object.keys(choices) as FilterKey[]).some(
      (key) =>
        filterValues[key] && !Object.hasOwn(choices[key], filterValues[key])
    )
  )
    return null;
  if ((from && !day(from)) || (to && !day(to)) || (from && to && from > to))
    return null;
  if (pageCode && !/^[1-9]\d{0,2}$/.test(pageCode)) return null;
  const page = pageCode ? Number(pageCode) : 1;
  if (page > MAX_PAGE) return null;
  return { ...filterValues, from, to, page };
}

export function boardHref(filters: Filters, page: number) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (key !== 'page' && value) query.set(key, String(value));
  }
  if (page > 1) query.set('page', String(page));
  return query.size ? '/admin/projects?' + query : '/admin/projects';
}

export function boardLabel(key: FilterKey, value: string | null) {
  if (!value) return 'Not provided';
  const labels = choices[key] as Record<string, string>;
  return Object.hasOwn(labels, value)
    ? labels[value]
    : value.replaceAll('_', ' ');
}

type FollowUpContext = {
  bucket: FollowUpBucket;
  window: CalendarWindow;
  status: string;
};
function decodeRow(
  value: unknown,
  followUp?: FollowUpContext
): BoardRow | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const { id, lead_id, status, created_at, updated_at, lead } = row;
  if (
    typeof id !== 'string' ||
    !UUID.test(id) ||
    (lead_id !== null &&
      (typeof lead_id !== 'string' || !UUID.test(lead_id))) ||
    typeof status !== 'string' ||
    !Object.hasOwn(choices.status, status) ||
    typeof created_at !== 'string' ||
    !Number.isFinite(Date.parse(created_at)) ||
    typeof updated_at !== 'string' ||
    !Number.isFinite(Date.parse(updated_at))
  )
    return null;
  if (
    lead !== null &&
    (!lead || typeof lead !== 'object' || Array.isArray(lead))
  )
    return null;
  const embedded = lead as Record<string, unknown> | null;
  if (
    embedded &&
    (embedded.id !== lead_id ||
      [
        'project_title',
        'full_name',
        'project_type',
        'timeline',
        'budget_range',
      ].some(
        (key) => embedded[key] !== null && typeof embedded[key] !== 'string'
      ))
  )
    return null;
  const field = (key: string) =>
    typeof embedded?.[key] === 'string' ? embedded[key] : null;
  const followUpDate =
    followUp &&
    matchesFollowUp(
      status,
      row.follow_up_date,
      followUp.bucket,
      followUp.window
    ) &&
    (!followUp.status || status === followUp.status)
      ? row.follow_up_date
      : undefined;
  if (followUp && !followUpDate) return null;
  return {
    id,
    leadId: embedded ? lead_id : null,
    title: field('project_title'),
    leadName: field('full_name'),
    type: field('project_type'),
    timeline: field('timeline'),
    budget: field('budget_range'),
    status,
    createdAt: created_at,
    updatedAt: updated_at,
    ...(followUpDate ? { followUpDate } : {}),
  };
}

export async function readProjectBoard(
  admin: AdminSession | null | undefined,
  params: URLSearchParams,
  now = new Date()
): Promise<BoardResult> {
  if (!isAdmin(admin)) return { kind: 'forbidden' };
  const filters = parseBoardFilters(params);
  if (!filters) return { kind: 'invalid_filters' };
  if (process.env.SUPABASE_MOCK_MODE === 'true') return { kind: 'unavailable' };
  try {
    const { status, type, timeline, budget, follow_up, from, to, page } =
      filters;
    const window = follow_up ? followUpWindow(now) : null;
    if (follow_up && !window) return { kind: 'unavailable' };
    const followUp: FollowUpContext | undefined = window
      ? { bucket: follow_up as FollowUpBucket, window, status }
      : undefined;
    const join = type || timeline || budget ? '!inner' : '';
    let query = getSupabaseServerClient()
      .from('projects')
      .select(
        `${baseColumns}${followUp ? ',follow_up_date' : ''},lead:${leadRelation}${join}(${embeddedColumns})`
      );
    if (followUp) {
      query = query.in('status', [...FOLLOW_UP_STATUSES]);
      query =
        followUp.bucket === 'overdue'
          ? query.lt('follow_up_date', followUp.window.today)
          : query
              .gte('follow_up_date', followUp.window.today)
              .lte('follow_up_date', followUp.window.through);
    }
    if (status) query = query.eq('status', status);
    if (type) query = query.eq('lead.project_type', type);
    if (timeline) query = query.eq('lead.timeline', timeline);
    if (budget) query = query.eq('lead.budget_range', budget);
    if (from) query = query.gte('created_at', from + 'T00:00:00.000Z');
    if (to) {
      const end = day(to)!;
      end.setUTCDate(end.getUTCDate() + 1);
      query = query.lt('created_at', end.toISOString());
    }
    const start = (page - 1) * BOARD_PAGE_SIZE;
    const { data, error } = await query
      .order(followUp ? 'follow_up_date' : 'created_at', {
        ascending: Boolean(followUp),
      })
      .order('id', { ascending: Boolean(followUp) })
      .range(start, start + BOARD_PAGE_SIZE);
    if (error || !Array.isArray(data) || data.length > BOARD_PAGE_SIZE + 1)
      return { kind: 'unavailable' };
    const decoded = data.map((value) => decodeRow(value, followUp));
    if (decoded.some((row) => row === null)) return { kind: 'unavailable' };
    const rows = decoded.filter((row) => row !== null);
    if (followUp) {
      // Verify ordered page including the lookahead row; never re-sort a page
      // locally when the database's pagination boundary would be different.
      const ids = new Set<string>();
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const id = row.id.toLowerCase();
        if (ids.has(id)) return { kind: 'unavailable' };
        ids.add(id);
        const previous = rows[i - 1];
        if (
          previous &&
          (previous.followUpDate! > row.followUpDate! ||
            (previous.followUpDate === row.followUpDate &&
              previous.id.toLowerCase() >= id))
        )
          return { kind: 'unavailable' };
      }
    }
    return {
      kind: 'ok',
      filters,
      rows: rows.slice(0, BOARD_PAGE_SIZE),
      hasNext: rows.length > BOARD_PAGE_SIZE && page < MAX_PAGE,
    };
  } catch {
    return { kind: 'unavailable' };
  }
}

export async function readProjectSummary(
  admin: AdminSession | null | undefined,
  input?: string
): Promise<Failure | { kind: 'ok'; row: BoardRow }> {
  if (!isAdmin(admin)) return { kind: 'forbidden' };
  if (!input || !UUID.test(input)) return { kind: 'not_found' };
  if (process.env.SUPABASE_MOCK_MODE === 'true') return { kind: 'unavailable' };
  try {
    const id = input.toLowerCase();
    const { data, error } = await getSupabaseServerClient()
      .from('projects')
      .select(`${baseColumns},lead:${leadRelation}(${embeddedColumns})`)
      .eq('id', id)
      .limit(1);
    if (error || !Array.isArray(data)) return { kind: 'unavailable' };
    if (!data.length) return { kind: 'not_found' };
    const row = decodeRow(data[0]);
    if (data.length !== 1 || !row || row.id.toLowerCase() !== id)
      return { kind: 'unavailable' };
    return { kind: 'ok', row };
  } catch {
    return { kind: 'unavailable' };
  }
}

/** Bounded, contact-free projection for the admin landing page. */
export async function readRecentProjects(admin: AdminSession) {
  if (!isAdmin(admin) || process.env.SUPABASE_MOCK_MODE === 'true') return null;
  try {
    const { data, error } = await getSupabaseServerClient()
      .from('projects')
      .select(`id,status,updated_at,lead:${leadRelation}(project_title)`)
      .order('updated_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(5);
    if (error || !Array.isArray(data) || data.length > 5) return null;
    const rows = [];
    for (const row of data) {
      if (
        !row ||
        typeof row.id !== 'string' ||
        !UUID.test(row.id) ||
        typeof row.status !== 'string' ||
        typeof row.updated_at !== 'string' ||
        !Number.isFinite(Date.parse(row.updated_at)) ||
        (row.lead !== null &&
          typeof row.lead?.project_title !== 'string' &&
          row.lead?.project_title !== null)
      )
        return null;
      rows.push({
        id: row.id,
        status: row.status,
        updatedAt: row.updated_at,
        title: row.lead?.project_title ?? null,
      });
    }
    return rows;
  } catch {
    return null;
  }
}
