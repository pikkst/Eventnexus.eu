import { expect, test } from '@playwright/test';
import type { AdminSession } from '../../src/lib/auth/session';
import { readInquiryProjectLinks } from '../../src/lib/admin/inquiry-project-links';

const admin: AdminSession = { role: 'admin', user: { id: 'fixture-admin' } };
const ids = Array.from(
  { length: 26 },
  (_, index) => '00000000-0000-4000-8000-' + String(index + 1).padStart(12, '0')
);
const project = 'aaaaaaaa-0000-4000-8000-000000000001';
const second = 'aaaaaaaa-0000-4000-8000-000000000002';

async function run(
  requested: readonly string[],
  response: unknown,
  session: AdminSession | null = admin,
  status = 200,
  mock = false
) {
  const calls: { url: URL; method: string }[] = [];
  const env = {
    SUPABASE_URL: 'https://inquiry-project-links.example.test',
    SUPABASE_SERVICE_ROLE_KEY: 'synthetic-only',
    SUPABASE_MOCK_MODE: mock ? 'true' : 'false',
  };
  const old = Object.entries(env).map(
    ([key, value]) => [key, process.env[key], value] as const
  );
  for (const [key, , value] of old) process.env[key] = value;
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method =
      init?.method || (input instanceof Request ? input.method : 'GET');
    calls.push({ url, method });
    if (url.origin !== env.SUPABASE_URL)
      throw new Error('Tests cannot access a real database');
    if (response instanceof Error) throw response;
    return Response.json(response, { status });
  };
  try {
    return { result: await readInquiryProjectLinks(session, requested), calls };
  } finally {
    globalThis.fetch = original;
    for (const [key, value] of old) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('reads only exact previously visible inquiry IDs in one bounded GET and returns only association IDs', async () => {
  const { result, calls } = await run(ids.slice(0, 25), [
    { id: project.toUpperCase(), lead_id: ids[0], admin_notes: 'private' },
    { id: second, lead_id: ids[24], email: 'not-for-inbox@example.test' },
  ]);
  expect(result).toEqual({
    kind: 'ok',
    links: new Map([
      [ids[0], project],
      [ids[24], second],
    ]),
  });
  expect(calls).toHaveLength(1);
  expect(calls[0].method).toBe('GET');
  expect(calls[0].url.pathname).toBe('/rest/v1/projects');
  expect(calls[0].url.searchParams.get('select')).toBe('id,lead_id');
  expect(calls[0].url.searchParams.get('lead_id')).toBe(
    'in.(' + ids.slice(0, 25).join(',') + ')'
  );
  expect(calls[0].url.searchParams.get('limit')).toBe('26');
  expect(calls[0].url.searchParams.has('offset')).toBe(false);
});

test('rejects unauthorized, duplicate, malformed and oversized inputs before any database read', async () => {
  for (const session of [
    null,
    { role: 'user', user: { id: 'member' } },
    { role: 'admin', user: { id: '' } },
  ] as const)
    expect(await run([ids[0]], [], session as AdminSession | null)).toEqual({
      result: { kind: 'forbidden' },
      calls: [],
    });
  for (const requested of [ids, [ids[0], ids[0]], ['invalid'], [ids[0], '']])
    expect(await run(requested, [])).toEqual({
      result: { kind: 'unavailable' },
      calls: [],
    });
  expect(await run([ids[0]], [], admin, 200, true)).toEqual({
    result: { kind: 'unavailable' },
    calls: [],
  });
  expect(await run([], [])).toEqual({
    result: { kind: 'ok', links: new Map() },
    calls: [],
  });
});

test('only an exact successful empty association read means no links; failures are unknown', async () => {
  const ready = await run([ids[0]], []);
  expect(ready.result).toEqual({ kind: 'ok', links: new Map() });
  expect(ready.calls).toHaveLength(1);
  for (const [body, status] of [
    [{}, 503],
    [null, 200],
    [new Error('synthetic unavailable'), 200],
  ] as const) {
    const actual = await run([ids[0]], body, admin, status);
    expect(actual.result).toEqual({ kind: 'unavailable' });
    expect(actual.calls.length).toBeGreaterThan(0);
  }
});

test('rejects all partial association claims for duplicate or malformed/unrequested project rows', async () => {
  for (const response of [
    [
      { id: project, lead_id: ids[0] },
      { id: second, lead_id: ids[0] },
    ],
    [
      { id: project, lead_id: ids[0] },
      { id: project, lead_id: ids[1] },
    ],
    [
      { id: project, lead_id: ids[0] },
      { id: second, lead_id: ids[2] },
    ],
    [
      { id: project, lead_id: ids[0] },
      { id: 'invalid', lead_id: ids[1] },
    ],
    [{ id: project, lead_id: null }],
    [null],
    [
      { id: project, lead_id: ids[0] },
      { id: second, lead_id: ids[1] },
      { id: second, lead_id: ids[2] },
    ],
  ]) {
    const actual = await run([ids[0], ids[1]], response);
    expect(actual.result).toEqual({ kind: 'unavailable' });
    expect(actual.calls).toHaveLength(1);
  }
});
