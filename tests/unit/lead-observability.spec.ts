import { expect, test } from '@playwright/test';
import { POST } from '../../src/pages/api/submit-lead';

type Scenario = 'stored' | 'database-error' | 'email-rejected';
const FICTITIOUS_EMAIL = 'synthetic.lead@example.test';
const PRIVATE_DETAIL = 'synthetic detail that must not appear in logs';

async function runSubmission(scenario: Scenario) {
  const calls: string[] = [];
  const logs: string[] = [];
  const env = {
    SUPABASE_URL: 'https://lead-db.example.test',
    SUPABASE_SERVICE_ROLE_KEY: 'synthetic-key-do-not-use',
    SUPABASE_MOCK_MODE: 'false',
    TURNSTILE_SECRET_KEY: '',
    RESEND_API_KEY: 're_synthetic',
    RESEND_FROM_EMAIL: 'sender@example.test',
    LEAD_NOTIFICATION_EMAIL: 'recipient@example.test',
  };
  const oldEnv = Object.entries(env).map(
    ([key, value]) => [key, process.env[key], value] as const
  );
  for (const [key, , value] of oldEnv) process.env[key] = value;

  const originalFetch = globalThis.fetch;
  const originalConsole = {
    log: console.log,
    warn: console.warn,
    error: console.error,
  };
  const capture = (...parts: unknown[]) =>
    void logs.push(parts.map(String).join(' '));

  console.log = console.warn = console.error = capture;

  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method =
      init?.method || (input instanceof Request ? input.method : 'GET');

    if (
      url.origin === 'https://lead-db.example.test' &&
      url.pathname === '/rest/v1/project_leads'
    ) {
      if (method === 'GET') {
        calls.push('duplicate check');
        return Response.json([]);
      }
      if (method === 'POST') {
        calls.push('lead insert');
        if (scenario === 'database-error') {
          return Response.json(
            { code: '23514', message: PRIVATE_DETAIL },
            { status: 400 }
          );
        }
        const body = JSON.parse(String(init?.body));
        expect(body).toMatchObject({
          email: FICTITIOUS_EMAIL,
          status: 'new',
          idea_description: expect.stringContaining(PRIVATE_DETAIL),
        });
        return Response.json({ id: 'synthetic-lead-id' }, { status: 201 });
      }
    }

    if (
      url.origin === 'https://api.resend.com' &&
      url.pathname === '/emails' &&
      method === 'POST'
    ) {
      calls.push('notification');
      const body = JSON.parse(String(init?.body));
      expect(body.to).toEqual(['recipient@example.test']);
      expect(body.html).toContain('synthetic-lead-id');
      if (scenario === 'email-rejected') {
        return Response.json(
          { name: 'validation_error', message: PRIVATE_DETAIL },
          { status: 422 }
        );
      }
      return Response.json({ id: 'synthetic-email-id' });
    }

    calls.push('unexpected provider call');
    throw new Error('Unexpected provider call was blocked by the test');
  };

  try {
    const form = new FormData();
    form.set('fullName', 'Synthetic Lead');
    form.set('email', FICTITIOUS_EMAIL);
    form.set('contactMessage', `Test request containing ${PRIVATE_DETAIL}.`);
    form.set('consent', 'on');
    form.set('formLoadedAt', new Date(Date.now() - 10_000).toISOString());
    const req = new Request('https://eventnexus.example.test/api/submit-lead', {
      method: 'POST',
      body: form,
    });

    const response = await POST({ request: req } as Parameters<typeof POST>[0]);
    return {
      response,
      body: await response.json(),
      calls,
      logs: logs.join('\n'),
    };
  } finally {
    globalThis.fetch = originalFetch;
    Object.assign(console, originalConsole);
    for (const [key, previous] of oldEnv) {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    }
  }
}

test('storage failure returns a safe reference and never attempts a notification', async () => {
  const { response, body, calls, logs } = await runSubmission('database-error');
  expect(response.status).toBe(500);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  const requestId = response.headers.get('X-Request-ID');
  expect(requestId).toMatch(/^[a-f0-9-]{36}$/);
  expect(body).toEqual({
    error: 'Submission failed',
    code: 'LEAD_STORAGE_FAILED',
    requestId,
  });
  expect(calls).toEqual(['duplicate check', 'lead insert']);
  expect(logs).toContain(String(requestId));
  expect(logs).toContain('LEAD_STORAGE_FAILED');
  expect(logs).not.toContain(PRIVATE_DETAIL);
  expect(logs).not.toContain(FICTITIOUS_EMAIL);
});

for (const scenario of ['stored', 'email-rejected'] as const) {
  test(`lead remains saved when the notification is ${scenario === 'stored' ? 'accepted' : 'rejected'}`, async () => {
    const { response, body, calls, logs } = await runSubmission(scenario);
    expect(response.status).toBe(200);
    expect(body).toEqual({ ok: true, id: 'synthetic-lead-id' });
    expect(calls).toEqual(['duplicate check', 'lead insert', 'notification']);
    expect(logs).toContain(String(response.headers.get('X-Request-ID')));
    expect(logs).toContain('Lead submission successful');
    if (scenario === 'email-rejected') {
      expect(logs).toContain('LEAD_NOTIFICATION_FAILED');
      expect(logs).not.toContain('Lead notification accepted');
    } else {
      expect(logs).toContain('Lead notification accepted');
      expect(logs).not.toContain('LEAD_NOTIFICATION_FAILED');
    }
    expect(logs).not.toContain(PRIVATE_DETAIL);
    expect(logs).not.toContain(FICTITIOUS_EMAIL);
  });
}
