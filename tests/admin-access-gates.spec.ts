import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';

test.describe.configure({ mode: 'default' });

const id = 'a0fab056-51c7-4744-aa02-cf749b459707';
const email = 'admin-fixture@example.test';
const cookie = (marker: string) => `sb-access-token=synthetic-${marker}`;
const expired = 'sb-access-token=expired; sb-refresh-token=synthetic-refresh';
const profileIds = {
  admin: id,
  member: 'ebeaf056-51c7-4744-aa02-cf749b459707',
  missing: 'c0fab056-51c7-4744-aa02-cf749b459707',
  unavailable: 'd0fab056-51c7-4744-aa02-cf749b459707',
};
const calls: string[] = [];
const stub = createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  calls.push(url.pathname);
  const json = (value: unknown, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(value));
  };
  if (url.pathname === '/auth/v1/user') {
    const marker = req.headers.authorization?.replace('Bearer synthetic-', '');
    const profileId = profileIds[marker as keyof typeof profileIds];
    return profileId
      ? json({ id: profileId, email, user_metadata: { role: 'admin' } })
      : json({ msg: 'Expired token' }, 401);
  }
  if (url.pathname === '/auth/v1/token') {
    if (url.searchParams.get('grant_type') !== 'refresh_token')
      return json({}, 400);
    return json({
      user: { id, email },
      access_token: 'synthetic-new-access',
      refresh_token: 'synthetic-new-refresh',
      expires_in: 3600,
      token_type: 'bearer',
    });
  }
  if (url.pathname === '/rest/v1/profiles') {
    if (
      req.headers.apikey !== 'synthetic-server-key' ||
      url.searchParams.get('select') !== 'role'
    ) {
      return json({ message: 'Unexpected role lookup' }, 403);
    }
    const lookup = url.searchParams.get('id');
    if (lookup === `eq.${profileIds.admin}`) return json({ role: 'admin' });
    if (lookup === `eq.${profileIds.member}`) return json({ role: 'user' });
    if (lookup === `eq.${profileIds.unavailable}`)
      return json({ message: 'Unavailable' }, 503);
    return json({ message: 'Missing profile' }, 406);
  }
  if (url.pathname === '/rest/v1/projects') {
    if (req.method !== 'GET' || req.headers.apikey !== 'synthetic-server-key')
      return json({ message: 'Unexpected project read' }, 403);
    return json([]);
  }
  return json({ message: 'Unexpected fixture route' }, 404);
});

let server: ChildProcess | undefined;
let base: string;

test.beforeAll(async () => {
  test.setTimeout(60_000);
  stub.listen(0, '127.0.0.1');
  await once(stub, 'listening');
  const upstreamPort = (stub.address() as AddressInfo).port;
  const env = {
    ...process.env,
    SUPABASE_URL: `http://127.0.0.1:${upstreamPort}`,
    PUBLIC_SUPABASE_URL: `http://127.0.0.1:${upstreamPort}`,
    PUBLIC_SUPABASE_ANON_KEY: 'synthetic-anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'synthetic-server-key',
    SUPABASE_MOCK_MODE: 'false',
    ASTRO_TELEMETRY_DISABLED: '1',
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
  };
  server = spawn(
    process.execPath,
    [
      'node_modules/astro/astro.js',
      'dev',
      '--host',
      '127.0.0.1',
      '--port',
      '0',
    ],
    { env, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  const result = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Astro fixture startup timed out')),
      35_000
    );
    let output = '';
    function consume(chunk: Buffer) {
      output = (output + chunk.toString()).slice(-8000);
      const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)\//);
      if (match && Number(match[1]) > 0) {
        clearTimeout(timer);
        resolve(match[0].replace(/\/$/, ''));
      }
    }
    server?.stdout?.on('data', consume);
    server?.stderr?.on('data', consume);
    server?.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    server?.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Astro fixture exited (${code})`));
    });
  });
  base = result;
});

test.afterAll(async () => {
  if (server && server.exitCode === null && server.signalCode === null) {
    const exit = once(server, 'exit');
    server.kill();
    await exit;
  }
  if (stub.listening)
    await new Promise<void>((resolve) => stub.close(() => resolve()));
});

test('anonymous admin routes redirect without reaching the auth service', async ({
  request,
}) => {
  const before = calls.length;
  for (const path of ['/admin', '/admin/leads', '/admin/leads/' + id]) {
    const response = await request.get(base + path, { maxRedirects: 0 });
    expect(response.status()).toBe(302);
    expect(response.headers().location).toBe('/admin/login');
    expect(response.headers()['cache-control']).toBe('no-store');
    expect(await response.text()).toBe('');
  }
  expect((await request.get(base + '/admin/login')).ok()).toBe(true);
  expect(calls.length).toBe(before);
});

test('non-admin and unavailable role lookups never reach protected pages', async ({
  request,
}) => {
  const before = calls.length;
  for (const role of ['member', 'missing', 'unavailable']) {
    for (const path of ['/admin', '/admin/leads/' + id]) {
      const response = await request.get(base + path, {
        headers: { Cookie: cookie(role) },
        maxRedirects: 0,
      });
      expect(response.status()).toBe(403);
      expect(response.headers()['cache-control']).toBe('no-store');
      expect(response.headers()['set-cookie']).toBeUndefined();
      expect(await response.text()).toBe('Forbidden');
    }
  }
  expect(calls.slice(before)).not.toContain('/rest/v1/projects');
  expect(calls.slice(before)).not.toContain('/rest/v1/project_leads');
});

test('verified admin reaches the workspace and bypasses the login form', async ({
  request,
}) => {
  const headers = { Cookie: cookie('admin') };
  const page = await request.get(base + '/admin', { headers, maxRedirects: 0 });
  expect(page.status()).toBe(200);
  expect(page.headers()['cache-control']).toBe('no-store');
  expect(await page.text()).toContain('Admin workspace');
  const login = await request.get(base + '/admin/login', {
    headers,
    maxRedirects: 0,
  });
  expect(login.status()).toBe(302);
  expect(login.headers().location).toBe('/admin');
});

test('expired access is refreshed and the rotated cookies remain HttpOnly', async ({
  request,
}) => {
  const before = calls.length;
  const response = await request.get(base + '/admin', {
    headers: { Cookie: expired },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(200);
  expect(calls.slice(before)).toEqual([
    '/auth/v1/user',
    '/auth/v1/token',
    '/rest/v1/profiles',
    '/rest/v1/projects',
  ]);
  expect(await response.text()).toContain('No projects on this page');
  const cookies = response
    .headersArray()
    .filter(({ name }) => name.toLowerCase() === 'set-cookie')
    .map(({ value }) => value);
  expect(cookies).toHaveLength(2);
  expect(cookies.every((value) => /HttpOnly/i.test(value))).toBe(true);
  expect(
    cookies.some((value) =>
      value.startsWith('sb-access-token=synthetic-new-access;')
    )
  ).toBe(true);
  expect(
    cookies.some((value) =>
      value.startsWith('sb-refresh-token=synthetic-new-refresh;')
    )
  ).toBe(true);
});

test('identity replies for admin and non-admin cannot be cached', async ({
  request,
}) => {
  for (const role of ['member', 'admin']) {
    const response = await request.get(base + '/api/admin/auth/me', {
      headers: { Cookie: cookie(role) },
    });
    expect(response.headers()['cache-control']).toBe('no-store');
    expect(await response.json()).toEqual(
      role === 'admin'
        ? { authenticated: true, user: { id, email }, role: 'admin' }
        : { authenticated: false }
    );
  }
});

test('logout clears both cookies at the same path and cannot be cached', async ({
  request,
}) => {
  const active = await request.get(base + '/admin', {
    headers: { Cookie: expired },
    maxRedirects: 0,
  });
  expect(active.status()).toBe(200);
  const response = await request.post(base + '/api/admin/auth/logout', {
    headers: { Origin: base },
  });
  expect(response.headers()['cache-control']).toBe('no-store');
  const cookies = response
    .headersArray()
    .filter(({ name }) => name.toLowerCase() === 'set-cookie')
    .map(({ value }) => value);
  expect(cookies).toHaveLength(2);
  for (const name of ['sb-access-token', 'sb-refresh-token']) {
    expect(
      cookies.some(
        (value) =>
          value.startsWith(name + '=') &&
          /Path=\//i.test(value) &&
          /Expires=|Max-Age=0/i.test(value)
      )
    ).toBe(true);
  }
  expect(await response.json()).toEqual({ ok: true });
  const denied = await request.get(base + '/admin', { maxRedirects: 0 });
  expect(denied.status()).toBe(302);
  expect(denied.headers().location).toBe('/admin/login');
});
