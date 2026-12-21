import { expect, test } from '@playwright/test';
import type { CreateEmailResponse, ErrorResponse } from 'resend';
import { createResendDraftProvider } from '../../src/lib/resend/project-drafts';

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
