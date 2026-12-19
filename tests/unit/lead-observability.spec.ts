import { expect, test } from '@playwright/test';
import { readLeadInbox } from '../../src/lib/admin/lead-inbox';
import { POST } from '../../src/pages/api/submit-lead';

type Scenario = 'stored' | 'database-error' | 'email-rejected';
const FICTITIOUS_EMAIL = 'synthetic.lead@example.test';
const LEAD_ID = 'c5b29f09-13b1-4f3e-b13b-a34333f057ed';
const CREATED_AT = '2026-12-19T13:00:00Z';
const PRIVATE_DETAIL = 'synthetic detail that must not appear in logs';

async function runSubmission(scenario: Scenario) {
  const calls: string[] = [];
  const logs: string[] = [];
  const storedLeads = new Map<string, Record<string, unknown>>();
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
        if (url.searchParams.has('id')) {
          calls.push('admin inbox read');
          expect(url.searchParams.get('select')).toBe(
            'id,created_at,status,project_title'
          );
          expect(url.searchParams.get('limit')).toBe('1');
          const filter = url.searchParams.get('id') ?? '';
          expect(filter).toBe(`eq.${LEAD_ID}`);
          const lead = storedLeads.get(filter.slice(3));
          return Response.json(lead ? [lead] : []);
        }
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
        storedLeads.set(LEAD_ID, {
          ...body,
          id: LEAD_ID,
          created_at: CREATED_AT,
        });
        return Response.json({ id: LEAD_ID }, { status: 201 });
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
      expect(storedLeads.has(LEAD_ID)).toBe(true);
      expect(body.html).toContain(LEAD_ID);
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
    const body = await response.json();
    const inbox =
      body.ok === true
        ? await readLeadInbox(
            { role: 'admin', user: { id: 'synthetic-admin' } },
            body.id
          )
        : null;
    return {
      response,
      body,
      inbox,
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
  test(`the saved lead is visible to an admin when notification is ${scenario === 'stored' ? 'accepted' : 'rejected'}`, async () => {
    const { response, body, inbox, calls, logs } =
      await runSubmission(scenario);
    expect(response.status).toBe(200);
    expect(body).toEqual({ ok: true, id: LEAD_ID });
    expect(inbox).toEqual({
      kind: 'ok',
      reference: LEAD_ID,
      leads: [
        {
          id: LEAD_ID,
          created_at: CREATED_AT,
          status: 'new',
          project_title: expect.any(String),
        },
      ],
    });
    expect(calls).toEqual([
      'duplicate check',
      'lead insert',
      'notification',
      'admin inbox read',
    ]);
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
