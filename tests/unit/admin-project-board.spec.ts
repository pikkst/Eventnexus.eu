import { expect, test } from '@playwright/test';
import type { AdminSession } from '../../src/lib/auth/session';
import {
  BOARD_PAGE_SIZE,
  boardHref,
  parseBoardFilters,
  readProjectBoard,
  readProjectSummary,
} from '../../src/lib/admin/project-board';
import { GET as api } from '../../src/pages/api/admin/projects';

const id = 'c5b29f09-13b1-4f3e-b13b-a34333f057ed';
const lead = '0651f8d8-68eb-43a8-88f9-af3013fb69cd';
const admin: AdminSession = { role: 'admin', user: { id: 'fixture-admin' } };
const row = {
  id,
  lead_id: lead,
  status: 'new',
  created_at: '2026-12-19T13:00:00Z',
  updated_at: '2026-12-19T13:00:00Z',
  lead: {
    id: lead,
    project_title: 'Synthetic project',
    full_name: 'Synthetic contact',
    project_type: 'landing_page',
    timeline: 'exploring',
    budget_range: 'not_sure_yet',
    email: 'not-for-board@example.test',
  },
  admin_notes: 'not-for-board',
};
const fixture = 'https://projects.example.test';

async function withUpstream<T>(
  action: () => Promise<T>,
  body: unknown = [row],
  status = 200
) {
  const values = {
    SUPABASE_URL: fixture,
    SUPABASE_SERVICE_ROLE_KEY: 'synthetic-key',
    SUPABASE_MOCK_MODE: 'false',
  };
  const old = Object.keys(values).map(
    (key) => [key, process.env[key]] as const
  );
  Object.assign(process.env, values);
  const original = globalThis.fetch;
  const calls: { url: URL; method: string }[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== fixture) throw new Error('Tests never reach production');
    calls.push({
      url,
      method: init?.method ?? (input instanceof Request ? input.method : 'GET'),
    });
    return Response.json(body, { status });
  };
  try {
    return { result: await action(), calls };
  } finally {
    globalThis.fetch = original;
    for (const [key, val] of old)
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
  }
}

test('invalid input, duplicate parameters and impossible dates are rejected before upstream', async () => {
  for (const query of [
    'status=anything',
    'type=other&type=saas_platform',
    'from=2026-02-31',
    'from=2026-02-02&to=2026-02-01',
    'page=0',
    'page=501',
    'budget=__proto__',
    'follow_up=anything',
    'follow_up=overdue&follow_up=upcoming',
  ]) {
    const r = await withUpstream(() =>
      readProjectBoard(admin, new URLSearchParams(query))
    );
    expect(r.result).toEqual({ kind: 'invalid_filters' });
    expect(r.calls).toEqual([]);
  }
});

test('public and missing identities cannot read project data or query upstream', async () => {
  const result = await withUpstream(() =>
    readProjectBoard(null, new URLSearchParams())
  );
  expect(result).toEqual({ result: { kind: 'forbidden' }, calls: [] });
  const request = new Request(
    'https://eventnexus.example.test/api/admin/projects'
  );
  const r = await withUpstream(async () =>
    api({ request, url: new URL(request.url) } as unknown as Parameters<
      typeof api
    >[0])
  );
  expect(r.calls).toEqual([]);
  expect(r.result.status).toBe(401);
  expect(r.result.headers.get('cache-control')).toBe('no-store');
});

test('all board filters are applied by the database before bounded pagination', async () => {
  const params = new URLSearchParams(
    'status=new&type=landing_page&timeline=exploring&budget=not_sure_yet&from=2026-12-01&to=2026-12-19&page=2'
  );
  const r = await withUpstream(
    () => readProjectBoard(admin, params),
    Array.from({ length: 26 }, () => row)
  );
  expect(r.result.kind).toBe('ok');
  if (r.result.kind !== 'ok') return;
  expect(r.result.rows).toHaveLength(BOARD_PAGE_SIZE);
  expect(r.result.hasNext).toBe(true);
  expect(r.calls).toHaveLength(1);
  expect(r.calls[0].method).toBe('GET');
  expect(r.calls[0].url.pathname).toBe('/rest/v1/projects');
  const q = r.calls[0].url.searchParams;
  expect(q.get('select')).toContain(
    'lead:project_leads!projects_lead_id_fkey!inner'
  );
  expect(q.get('status')).toBe('eq.new');
  expect(q.get('lead.project_type')).toBe('eq.landing_page');
  expect(q.get('lead.timeline')).toBe('eq.exploring');
  expect(q.get('lead.budget_range')).toBe('eq.not_sure_yet');
  expect(q.getAll('created_at')).toEqual([
    'gte.2026-12-01T00:00:00.000Z',
    'lt.2026-12-20T00:00:00.000Z',
  ]);
  expect(q.get('offset')).toBe('25');
  expect(q.get('limit')).toBe('26');
  expect(q.get('order')).toBe('created_at.desc,id.desc');
  expect(q.get('select')).not.toContain('follow_up_date');
  expect(r.result.rows[0]).not.toHaveProperty('followUpDate');
  expect(JSON.stringify(r.result)).not.toContain('not-for-board');
  const next = boardHref(r.result.filters, 3);
  expect(new URL(next, 'https://example.test').searchParams.get('type')).toBe(
    'landing_page'
  );
  expect(new URL(next, 'https://example.test').searchParams.get('page')).toBe(
    '3'
  );
});

test('missing table is not indistinguishable from an empty board and orphan rows are visible', async () => {
  const noParams = new URLSearchParams();
  expect(
    (
      await withUpstream(
        () => readProjectBoard(admin, noParams),
        { code: 'PGRST205' },
        404
      )
    ).result
  ).toEqual({ kind: 'unavailable' });
  const r = await withUpstream(
    () => readProjectBoard(admin, noParams),
    [{ ...row, lead_id: null, lead: null }]
  );
  expect(r.result).toMatchObject({
    kind: 'ok',
    rows: [{ id, leadId: null, title: null }],
  });
  expect(r.calls[0].url.searchParams.get('select')).not.toContain('!inner');
  const empty = await withUpstream(() => readProjectBoard(admin, noParams), []);
  expect(empty.result).toMatchObject({ kind: 'ok', rows: [], hasNext: false });
});

test('project summary only opens the exact matching ID', async () => {
  const r = await withUpstream(() =>
    readProjectSummary(admin, id.toUpperCase())
  );
  expect(r.result).toMatchObject({
    kind: 'ok',
    row: { id, leadId: lead, title: 'Synthetic project' },
  });
  expect(r.calls[0].url.searchParams.get('id')).toBe('eq.' + id);
  expect(
    (await withUpstream(() => readProjectSummary(admin, 'invalid'))).calls
  ).toEqual([]);
  expect(
    (await withUpstream(() => readProjectSummary(admin, lead))).result
  ).toEqual({ kind: 'unavailable' });
  expect(
    (await withUpstream(() => readProjectSummary(admin, id), [])).result
  ).toEqual({ kind: 'not_found' });
  expect(parseBoardFilters(new URLSearchParams())).toMatchObject({ page: 1 });
});

const followUpNow = new Date('2026-12-31T22:00:00Z');
const dueRow = (n: number, due: string) => ({
  ...row,
  id: '00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  status: 'awaiting_client_input',
  follow_up_date: due,
});

test('overdue drilldown uses Tallinn date, active statuses and exact ordered pagination with existing filters', async () => {
  const params = new URLSearchParams(
    'follow_up=overdue&status=awaiting_client_input&type=landing_page&from=2026-12-01&page=2'
  );
  const r = await withUpstream(
    () => readProjectBoard(admin, params, followUpNow),
    Array.from({ length: 26 }, (_, index) => dueRow(index + 1, '2026-12-31'))
  );
  expect(r.result.kind).toBe('ok');
  if (r.result.kind !== 'ok') return;
  expect(r.result.rows).toHaveLength(25);
  expect(r.result.rows[0].followUpDate).toBe('2026-12-31');
  expect(r.result.hasNext).toBe(true);
  expect(r.calls).toHaveLength(1);
  const q = r.calls[0].url.searchParams;
  expect(q.get('select')).toBe(
    'id,lead_id,status,created_at,updated_at,follow_up_date,lead:project_leads!projects_lead_id_fkey!inner(id,project_title,full_name,project_type,timeline,budget_range)'
  );
  expect(q.getAll('status')).toEqual([
    'in.(new,reviewed,accepted,in_progress,awaiting_client_input,delivered,blocked,on_hold)',
    'eq.awaiting_client_input',
  ]);
  expect(q.getAll('follow_up_date')).toEqual(['lt.2027-01-01']);
  expect(q.get('lead.project_type')).toBe('eq.landing_page');
  expect(q.get('created_at')).toBe('gte.2026-12-01T00:00:00.000Z');
  expect(q.get('order')).toBe('follow_up_date.asc,id.asc');
  expect(q.get('limit')).toBe('26');
  expect(q.get('offset')).toBe('25');
  const next = new URL(boardHref(r.result.filters, 3), 'https://example.test');
  expect(next.searchParams.get('follow_up')).toBe('overdue');
  expect(next.searchParams.get('status')).toBe('awaiting_client_input');
  expect(next.searchParams.get('type')).toBe('landing_page');
  expect(next.searchParams.get('page')).toBe('3');
});

test('upcoming drilldown includes today and next seven calendar days, rejects outside the window or terminal states', async () => {
  const params = new URLSearchParams('follow_up=upcoming');
  const from = dueRow(1, '2027-01-01');
  const through = dueRow(2, '2027-01-08');
  const result = await withUpstream(
    () => readProjectBoard(admin, params, followUpNow),
    [from, through]
  );
  expect(result.result.kind).toBe('ok');
  expect(result.calls[0].url.searchParams.getAll('follow_up_date')).toEqual([
    'gte.2027-01-01',
    'lte.2027-01-08',
  ]);
  expect(result.calls[0].url.searchParams.get('order')).toBe(
    'follow_up_date.asc,id.asc'
  );
  for (const bad of [
    [dueRow(1, '2026-12-31')],
    [dueRow(1, '2027-01-09')],
    [dueRow(1, '2027-02-30')],
    [{ ...from, status: 'completed' }],
    [{ ...from, follow_up_date: null }],
    [from, from],
    [through, from],
    Array.from({ length: 27 }, (_, i) => dueRow(i + 1, '2027-01-01')),
  ]) {
    expect(
      (
        await withUpstream(
          () => readProjectBoard(admin, params, followUpNow),
          bad
        )
      ).result
    ).toEqual({ kind: 'unavailable' });
  }
  expect(
    (await withUpstream(() => readProjectBoard(admin, params, followUpNow), []))
      .result
  ).toMatchObject({ kind: 'ok', rows: [], hasNext: false });
  expect(
    (
      await withUpstream(
        () => readProjectBoard(admin, params, followUpNow),
        {},
        503
      )
    ).result
  ).toEqual({ kind: 'unavailable' });
  const invalidWindow = await withUpstream(() =>
    readProjectBoard(admin, params, new Date(NaN))
  );
  expect(invalidWindow).toEqual({ result: { kind: 'unavailable' }, calls: [] });
});
