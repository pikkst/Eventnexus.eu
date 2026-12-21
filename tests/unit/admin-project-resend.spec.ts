import { expect, test } from '@playwright/test';
import { hasEmptyProjectMailTestBody } from '../../src/lib/admin/project-mail-test-gate';
import type { CreateEmailResponse, ErrorResponse } from 'resend';
import {
  createBoundedResendDraftProvider,
  createResendDraftProvider,
} from '../../src/lib/resend/project-drafts';

const key = 'eventnexus/project-draft/a0fab056-51c7-4744-aa02-cf749b459707';
const draft = {
  from: 'sender@example.test',
  to: 'recipient@example.test',
  subject: 'Test only',
  text: '<b>Plain text</b>',
};
const error = (
  name: ErrorResponse['name'],
  statusCode: number | null
): CreateEmailResponse => ({
  data: null,
  error: { name, statusCode, message: 'Fixture detail' },
  headers: null,
});

test('passes exact plaintext, recipient and idempotency key to the existing SDK interface', async () => {
  const calls: unknown[] = [];
  const provider = createResendDraftProvider(async (...args) => {
    calls.push(args);
    return { data: { id: 'test-provider-id' }, error: null, headers: null };
  });
  expect(await provider.submit(draft, key)).toEqual({
    kind: 'accepted',
    providerId: 'test-provider-id',
  });
  expect(calls).toEqual([
    [
      {
        from: draft.from,
        to: [draft.to],
        subject: draft.subject,
        text: draft.text,
      },
      { idempotencyKey: key },
    ],
  ]);
});

test('maps documented definitive rejection separately from ambiguous provider replies', async () => {
  expect(
    await createResendDraftProvider(async () =>
      error('validation_error', 400)
    ).submit(draft, key)
  ).toEqual({ kind: 'rejected' });
  const uncertain = [
    error('validation_error', 503),
    error('concurrent_idempotent_requests', 409),
    error('rate_limit_exceeded', 429),
    error('internal_server_error', 500),
    {
      data: { id: '' },
      error: null,
      headers: null,
    } satisfies CreateEmailResponse,
  ];
  for (const response of uncertain)
    expect(
      await createResendDraftProvider(async () => response).submit(draft, key)
    ).toEqual({ kind: 'unknown' });
});

test('does not retry transport errors or call Resend with an invalid key', async () => {
  let calls = 0;
  const provider = createResendDraftProvider(async () => {
    calls++;
    throw new Error('test response lost');
  });
  expect(await provider.submit(draft, 'wrong-key')).toEqual({
    kind: 'rejected',
  });
  expect(calls).toBe(0);
  expect(await provider.submit(draft, key)).toEqual({ kind: 'unknown' });
  expect(calls).toBe(1);
});

test('bounded smoke transport rejects an expired deadline and forwards one abortable Resend request', async () => {
  const calls: { url: string; args: RequestInit | undefined }[] = [];
  const clock = 1_800_000_000_000;
  const provider = createBoundedResendDraftProvider(
    'synthetic-key',
    async (url, args) => {
      calls.push({ url: String(url), args });
      return new Response(JSON.stringify({ id: 'smoke-1' }), { status: 200 });
    },
    () => clock
  );
  expect(await provider.submit(draft, key, clock + 1999)).toEqual({
    kind: 'unknown',
  });
  expect(calls).toHaveLength(0);
  expect(await provider.submit(draft, key, clock + 18000)).toEqual({
    kind: 'accepted',
    providerId: 'smoke-1',
  });
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe('https://api.resend.com/emails');
  const req = calls[0].args;
  expect(req?.signal).toBeInstanceOf(AbortSignal);
  expect(req?.redirect).toBe('manual');
  expect(new Headers(req?.headers).get('idempotency-key')).toBe(key);
  expect(JSON.parse(String(req?.body))).toEqual({
    from: draft.from,
    to: [draft.to],
    subject: draft.subject,
    text: draft.text,
  });
});

test('a Resend redirect is never followed or treated as acceptance', async () => {
  const calls: string[] = [];
  const clock = 1_800_000_000_000;
  const provider = createBoundedResendDraftProvider(
    'synthetic-key',
    async (url, options) => {
      calls.push(String(url));
      expect(options?.redirect).toBe('manual');
      return Response.json(
        { id: 'not-an-acceptance' },
        {
          status: 307,
          headers: { Location: 'https://other.example.test/blocked' },
        }
      );
    },
    () => clock
  );
  expect(await provider.submit(draft, key, clock + 60000)).toEqual({
    kind: 'unknown',
  });
  expect(calls).toEqual(['https://api.resend.com/emails']);
});

test('a bounded Resend transport loss is unknown and does not retry', async () => {
  let calls = 0;
  const clock = 1_800_000_000_000;
  const provider = createBoundedResendDraftProvider(
    'synthetic-key',
    async () => {
      calls++;
      throw new DOMException('test transport aborted', 'AbortError');
    },
    () => clock
  );
  expect(await provider.submit(draft, key, clock + 60000)).toEqual({
    kind: 'unknown',
  });
  expect(calls).toBe(1);
});

test('only zero-byte POST bodies are valid, including the empty Worker stream', async () => {
  const url = 'https://app.example.test/admin/smoke';
  expect(
    await hasEmptyProjectMailTestBody(new Request(url, { method: 'POST' }))
  ).toBe(true);
  const empty = new Response(
    new ReadableStream({
      start(c) {
        c.close();
      },
    })
  );
  const workerShape = { body: empty.body } as Request;
  expect(workerShape.body).not.toBeNull();
  expect(await hasEmptyProjectMailTestBody(workerShape)).toBe(true);
  for (const body of ['{}', ' ', 'x'.repeat(10000)]) {
    expect(
      await hasEmptyProjectMailTestBody(
        new Request(url, { method: 'POST', body })
      )
    ).toBe(false);
  }
  const broken = new Response(
    new ReadableStream({
      start(c) {
        c.error(new Error('read failed'));
      },
    })
  );
  expect(
    await hasEmptyProjectMailTestBody({ body: broken.body } as Request)
  ).toBe(false);
});
