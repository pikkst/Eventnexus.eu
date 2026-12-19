import { expect, test } from '@playwright/test';
import type { AdminSession } from '../../src/lib/auth/session';
import { readLeadInbox } from '../../src/lib/admin/lead-inbox';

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
  upstream: 'lead' | 'empty' | 'unavailable' | 'mocked' = 'lead'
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
    return Response.json([{ ...lead, email: 'not-for-list@example.test' }]);
  };

  try {
    return { result: await readLeadInbox(session, reference), calls };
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
