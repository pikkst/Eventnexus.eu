import { expect, test } from '@playwright/test';
import type { AdminSession } from '../../src/lib/auth/session';
import { readLeadDetail, readLeadInbox } from '../../src/lib/admin/lead-inbox';

const admin: AdminSession = { role: 'admin', user: { id: 'fixture-admin' } };
const leadId = 'c5b29f09-13b1-4f3e-b13b-a34333f057ed';
const lead = {
  id: leadId,
  created_at: '2026-12-19T13:00:00Z',
  status: 'new',
  project_title: 'Synthetic inquiry',
};

async function run(
  session: AdminSession | null,
  reference: string | null,
  upstream:
    | 'lead'
    | 'empty'
    | 'unavailable'
    | 'mocked'
    | 'wrong-id'
    | 'bad-shape' = 'lead',
  detail = false
) {
  const calls: Array<{ url: URL; method: string }> = [];
  const env = {
    SUPABASE_URL: 'https://lead-inbox.example.test',
    SUPABASE_SERVICE_ROLE_KEY: 'synthetic-only',
    SUPABASE_MOCK_MODE: upstream === 'mocked' ? 'true' : 'false',
  };
  const old = Object.entries(env).map(
    ([key, value]) => [key, process.env[key], value] as const
  );
  for (const [key, , value] of old) process.env[key] = value;
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method =
      init?.method || (input instanceof Request ? input.method : 'GET');
    calls.push({ url, method });

    if (url.origin !== 'https://lead-inbox.example.test') {
      throw new Error('Tests cannot access a real database');
    }
    if (upstream === 'unavailable') {
      return Response.json({ message: 'synthetic error' }, { status: 500 });
    }
    if (upstream === 'empty') return Response.json([]);
    if (detail) {
      return Response.json([
        {
          ...lead,
          id:
            upstream === 'wrong-id'
              ? '01234567-89ab-cdef-0123-456789abcdef'
              : leadId,
          full_name: 'Synthetic client',
          email: 'client@example.test',
          phone_or_channel: null,
          company_name: null,
          region: null,
          project_type: 'Landing page',
          idea_description: '<script>fictional</script>',
          target_users: null,
          problem_to_solve: null,
          desired_outcome: null,
          timeline: 'Just exploring',
          budget_range: 'Not sure yet',
          project_status: null,
          extra_notes: null,
          required_features: ['Public pages'],
          technical_needs: null,
          integrations: upstream === 'bad-shape' ? ['Email', 42] : ['Email'],
          extra_private_column: 'never returned',
        },
      ]);
    }
    return Response.json([{ ...lead, email: 'not-for-list@example.test' }]);
  };

  try {
    return {
      result: detail
        ? await readLeadDetail(session, reference ?? undefined)
        : await readLeadInbox(session, reference),
      calls,
    };
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of old) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('no database request before the admin role is verified', async () => {
  const actual = await run(null, leadId);
  expect(actual).toEqual({ result: { kind: 'forbidden' }, calls: [] });
});

test('recent list reads original leads only, without returning contact fields', async () => {
  const { result, calls } = await run(admin, null);
  expect(result).toEqual({ kind: 'ok', reference: '', leads: [lead] });
  expect(calls).toHaveLength(1);
  const [{ url, method }] = calls;
  expect(method).toBe('GET');
  expect(url.pathname).toBe('/rest/v1/project_leads');
  expect(url.searchParams.get('select')).toBe(
    'id,created_at,status,project_title'
  );
  expect(url.searchParams.get('limit')).toBe('25');
  expect(url.searchParams.get('order')).toBe('created_at.desc,id.desc');
});

test('finds an inquiry by the same ID as its submission', async () => {
  const { result, calls } = await run(admin, leadId);
  expect(result).toEqual({ kind: 'ok', reference: leadId, leads: [lead] });
  expect(calls[0].url.searchParams.get('id')).toBe(`eq.${leadId}`);
  expect(calls[0].url.searchParams.get('limit')).toBe('1');
});

test('validation failure and mock mode do not query or imply an empty inbox', async () => {
  expect(await run(admin, 'not-a-request-id')).toEqual({
    result: { kind: 'invalid_reference' },
    calls: [],
  });
  expect(await run(admin, null, 'mocked')).toEqual({
    result: { kind: 'unavailable' },
    calls: [],
  });
});

test('empty result and unavailable database remain distinguishable', async () => {
  expect((await run(admin, null, 'empty')).result).toEqual({
    kind: 'ok',
    reference: '',
    leads: [],
  });
  expect((await run(admin, null, 'unavailable')).result).toEqual({
    kind: 'unavailable',
  });
});

test('detail selects one exact inquiry and strips anything outside its projection', async () => {
  const { result, calls } = await run(
    admin,
    leadId.toUpperCase(),
    'lead',
    true
  );
  expect(result).toMatchObject({
    kind: 'ok',
    lead: {
      id: leadId,
      email: 'client@example.test',
      required_features: ['Public pages'],
      technical_needs: [],
      integrations: ['Email'],
    },
  });
  expect(JSON.stringify(result)).not.toContain('extra_private_column');
  expect(calls).toHaveLength(1);
  expect(calls[0].method).toBe('GET');
  expect(calls[0].url.pathname).toBe('/rest/v1/project_leads');
  expect(calls[0].url.searchParams.get('id')).toBe(`eq.${leadId}`);
  expect(calls[0].url.searchParams.get('limit')).toBe('1');
  expect(calls[0].url.searchParams.get('select')?.split(',')).toEqual([
    'id',
    'created_at',
    'status',
    'project_title',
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
    'required_features',
    'technical_needs',
    'integrations',
  ]);
});

test('detail rejects unauthorized or malformed requests before database access', async () => {
  expect(await run(null, leadId, 'lead', true)).toEqual({
    result: { kind: 'forbidden' },
    calls: [],
  });
  expect(
    await run({ user: { id: '' }, role: 'admin' }, leadId, 'lead', true)
  ).toEqual({ result: { kind: 'forbidden' }, calls: [] });
  expect(await run(admin, 'not-a-uuid', 'lead', true)).toEqual({
    result: { kind: 'invalid_reference' },
    calls: [],
  });
  expect(await run(admin, leadId, 'mocked', true)).toEqual({
    result: { kind: 'unavailable' },
    calls: [],
  });
});

test('detail distinguishes no match from unavailable or malformed data', async () => {
  expect((await run(admin, leadId, 'empty', true)).result).toEqual({
    kind: 'not_found',
  });
  for (const upstream of ['unavailable', 'wrong-id', 'bad-shape'] as const) {
    expect((await run(admin, leadId, upstream, true)).result).toEqual({
      kind: 'unavailable',
    });
  }
});
