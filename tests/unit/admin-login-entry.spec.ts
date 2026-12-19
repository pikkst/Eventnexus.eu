import { expect, test } from '@playwright/test';
import { POST } from '../../src/pages/api/admin/auth/login';
import { getAdminSession } from '../../src/lib/auth/session';

const url = 'https://eventnexus.example.test/api/admin/auth/login';
const email = 'admin@example.test';
const password = 'local-test-password';
const creds = { email, password };

async function runLogin(
  body: BodyInit,
  role: 'admin' | 'user' | 'no-config' | 'unavailable',
  headers?: HeadersInit
) {
  const keys = [
    'SUPABASE_URL',
    'PUBLIC_SUPABASE_URL',
    'PUBLIC_SUPABASE_ANON_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
  ];
  const previous = keys.map((key) => [key, process.env[key]] as const);
  for (const key of keys) delete process.env[key];

  if (role !== 'no-config') {
    process.env.SUPABASE_URL = 'https://auth.example.test';
    process.env.PUBLIC_SUPABASE_ANON_KEY = 'synthetic-anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-service-key';
  }

  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  const cookiesSet: Array<{ name: string; httpOnly?: boolean }> = [];
  globalThis.fetch = async (input, init) => {
    const target = new URL(
      input instanceof Request ? input.url : String(input)
    );
    if (target.origin !== 'https://auth.example.test') {
      calls.push('unexpected-provider');
      throw new Error('No external network allowed in this test');
    }
    calls.push(target.pathname);
    if (target.pathname === '/auth/v1/token') {
      expect(JSON.parse(String(init?.body))).toMatchObject(creds);
      return Response.json({
        access_token: 'synthetic-access-token',
        refresh_token: 'synthetic-refresh-token',
        expires_in: 3600,
        token_type: 'bearer',
        user: { id: 'synthetic-admin-id', email },
      });
    }
    if (target.pathname === '/rest/v1/profiles') {
      expect(target.searchParams.get('id')).toBe('eq.synthetic-admin-id');
      if (role === 'unavailable') {
        return Response.json(
          { message: 'synthetic upstream failure' },
          { status: 500 }
        );
      }
      return Response.json([{ role }]);
    }
    throw new Error('Unexpected mocked path');
  };

  try {
    const request = new Request(url, { method: 'POST', headers, body });
    const cookies = {
      set(name: string, _value: string, options: { httpOnly?: boolean }) {
        cookiesSet.push({ name, httpOnly: options.httpOnly });
      },
    };
    const response = await POST({
      request,
      cookies,
    } as unknown as Parameters<typeof POST>[0]);
    return { response, cookiesSet, calls };
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('cookie-free visitor does not need Supabase configuration', async () => {
  const result = await getAdminSession(new Request(url));
  expect(result).toEqual({ session: null, status: 'unauthenticated' });
});

test('native form signs in only after trusted admin role verification', async () => {
  const result = await runLogin(new URLSearchParams(creds), 'admin');
  expect(result.response.status).toBe(303);
  expect(result.response.headers.get('Location')).toBe('/admin');
  expect(result.response.headers.get('Cache-Control')).toBe('no-store');
  expect(result.calls).toEqual(['/auth/v1/token', '/rest/v1/profiles']);
  expect(result.cookiesSet).toEqual([
    { name: 'sb-access-token', httpOnly: true },
    { name: 'sb-refresh-token', httpOnly: true },
  ]);
});

test('JSON login denies a signed-in non-admin and never sets session cookies', async () => {
  const result = await runLogin(JSON.stringify(creds), 'user', {
    'Content-Type': 'application/json',
  });
  expect(result.response.status).toBe(303);
  expect(result.response.headers.get('Location')).toBe(
    '/admin/login?error=forbidden'
  );
  expect(result.calls).toEqual(['/auth/v1/token', '/rest/v1/profiles']);
  expect(result.cookiesSet).toEqual([]);
});

for (const state of ['no-config', 'unavailable'] as const) {
  test(`unavailable role verification fails closed: ${state}`, async () => {
    const result = await runLogin(new URLSearchParams(creds), state);
    expect(result.response.status).toBe(303);
    expect(result.response.headers.get('Location')).toBe(
      '/admin/login?error=service_unavailable'
    );
    expect(result.cookiesSet).toEqual([]);
    if (state === 'no-config') expect(result.calls).toEqual([]);
    else expect(result.calls).toEqual(['/auth/v1/token', '/rest/v1/profiles']);
  });
}
