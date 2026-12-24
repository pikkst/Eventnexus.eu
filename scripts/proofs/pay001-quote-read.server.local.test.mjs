import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import {
  localQuoteReadResponse,
  fixtureAnonKey,
  fixtureServiceKey,
} from './pay001-quote-read.server.local.mjs';

const actor = '00000000-0000-4000-8000-000000000101';
const project = '00000000-0000-4000-8000-000000000201';
const other = '00000000-0000-4000-8000-000000000301';

test('actual getAdminSession SDK, private projection and escaped HTTP response (simulated local Auth)', async () => {
  const calls = [];
  let mode = 'admin';
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    const url = new URL(req.url, 'http://localhost');
    calls.push(url.pathname);
    if (url.pathname === '/auth/v1/user') {
      assert.equal(req.headers.apikey, fixtureAnonKey);
      if (req.headers.authorization !== 'Bearer valid-fixture-access') {
        res.statusCode = 401;
        res.end(JSON.stringify({ msg: 'invalid fixture token' }));
        return;
      }
      res.end(
        JSON.stringify({
          id: actor,
          aud: 'authenticated',
          role: 'authenticated',
          email: 'fixture@example.test',
        })
      );
    } else if (url.pathname === '/rest/v1/profiles') {
      assert.equal(req.headers.authorization, 'Bearer ' + fixtureServiceKey);
      assert.equal(url.searchParams.get('id'), 'eq.' + actor);
      res.end(JSON.stringify({ role: mode }));
    } else {
      res.statusCode = 404;
      res.end('{}');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const keys = [
    'SUPABASE_URL',
    'PUBLIC_SUPABASE_URL',
    'PUBLIC_SUPABASE_ANON_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
  ];
  const old = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    SUPABASE_URL: origin,
    PUBLIC_SUPABASE_URL: origin,
    PUBLIC_SUPABASE_ANON_KEY: fixtureAnonKey,
    SUPABASE_SERVICE_ROLE_KEY: fixtureServiceKey,
  });
  try {
    const invoke = (cookie, id = project, query = '', projection = read) =>
      localQuoteReadResponse(
        new Request(origin + '/local-quote/' + id + query, {
          headers: { cookie },
        }),
        id,
        projection
      );
    const good = 'sb-access-token=valid-fixture-access';
    let lookups = 0;
    async function read(who, p) {
      lookups++;
      assert.equal(who, actor);
      assert.equal(p, project);
      return {
        kind: 'ok',
        history: [
          {
            version: 1,
            totalMinor: '999999999999',
            recordedAt: '2026-12-24T11:00:00.000Z',
          },
        ],
        hasMore: false,
        latestScope: '<script>fixture</script>',
      };
    }
    for (const cookie of ['', 'sb-access-token=forged', 'actor=' + actor]) {
      assert.equal((await invoke(cookie)).status, 403);
    }
    assert.equal(lookups, 0);
    mode = 'user';
    assert.equal((await invoke(good)).status, 403);
    mode = 'admin';
    assert.equal((await invoke(good, project, '?actor=' + other)).status, 503);
    assert.equal((await invoke(good, 'wrong')).status, 404);
    assert.equal(lookups, 0);
    const response = await invoke(good);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.match(
      response.headers.get('content-security-policy'),
      /default-src 'none'/
    );
    assert.equal(response.headers.get('set-cookie'), null);
    const body = await response.text();
    assert.match(body, /&lt;script&gt;fixture&lt;\/script&gt;/);
    assert.match(body, /€9,999,999,999\.99/);
    assert.ok(
      !body.includes('<script>') &&
        !body.includes(actor) &&
        !body.includes(project) &&
        !body.includes(fixtureServiceKey)
    );
    assert.equal(lookups, 1);
    // The verified session alone does not authorize stale/held/revoked DB state.
    for (const [result, status] of [
      [{ kind: 'forbidden' }, 403],
      [{ kind: 'not_found' }, 404],
      [{ kind: 'unavailable' }, 503],
      [null, 503],
      [
        { kind: 'ok', history: [], hasMore: false, latestScope: null, actor },
        503,
      ],
    ]) {
      const deny = await invoke(good, project, '', async () => result);
      assert.equal(deny.status, status);
      assert.equal(deny.headers.get('cache-control'), 'private, no-store');
      assert.ok(!(await deny.text()).includes(actor));
    }
    assert.equal(
      (
        await invoke(good, project, '', async () => {
          throw new Error(fixtureServiceKey);
        })
      ).status,
      503
    );
    const before = calls.length;
    process.env.SUPABASE_URL = 'https://invalid.example';
    assert.equal((await invoke(good)).status, 503);
    assert.equal(calls.length, before);
  } finally {
    for (const key of keys)
      old[key] === undefined
        ? delete process.env[key]
        : (process.env[key] = old[key]);
    await new Promise((resolve) => server.close(resolve));
  }
});
