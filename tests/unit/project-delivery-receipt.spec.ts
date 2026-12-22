import { expect, test } from '@playwright/test';
import { readWebhookBody } from '../../src/pages/api/webhooks/resend';
import { projectDeliveryReceipt } from '../../src/lib/webhooks/project-delivery-receipt';

const id = '56761188-7520-42d8-8898-ff6fc54ce618';
const at = '2026-07-08T23:41:12.126Z';
const recipient = 'project@example.test';
const sender = 'sender@example.test';
const data = {
  email_id: id,
  to: [recipient],
  subject: 'Private text',
  from: sender,
};

test('normalizes only per-recipient outcomes and retains no message content', () => {
  for (const state of [
    'delivered',
    'bounced',
    'failed',
    'suppressed',
    'complained',
  ]) {
    expect(
      projectDeliveryReceipt(
        { type: 'email.' + state, created_at: at, data },
        sender
      )
    ).toEqual({
      providerEmailId: id,
      recipient,
      occurredAt: at,
      state,
    });
  }
});
test('does not treat accepted, delayed, opened, clicked or inbound as delivery', () => {
  for (const type of [
    'email.sent',
    'email.delivery_delayed',
    'email.opened',
    'email.clicked',
    'email.received',
    'constructor',
  ]) {
    expect(
      projectDeliveryReceipt({ type, created_at: at, data }, sender)
    ).toBeNull();
  }
});
test('rejects malformed or ambiguous provider identity, recipient, and event time', () => {
  for (const invalid of [
    { ...data, email_id: 'unknown' },
    { ...data, to: [recipient, 'other@example.test'] },
    { ...data, to: [] },
    { ...data, to: recipient },
    { ...data, to: [' Alice <a@example.test>'] },
  ]) {
    expect(
      projectDeliveryReceipt(
        {
          type: 'email.delivered',
          created_at: at,
          data: invalid,
        },
        sender
      )
    ).toBeNull();
  }
  expect(
    projectDeliveryReceipt(
      {
        type: 'email.delivered',
        created_at: 'yesterday',
        data,
      },
      sender
    )
  ).toBeNull();
  expect(
    projectDeliveryReceipt(
      {
        type: 'email.delivered',
        created_at: at,
        data: [data],
      },
      sender
    )
  ).toBeNull();
});

test('accepts only the configured single sender mailbox, with optional display name', () => {
  for (const from of [
    sender,
    'Event Nexus <sender@EXAMPLE.TEST>',
    'Sender <sender@example.test>',
  ]) {
    expect(
      projectDeliveryReceipt(
        { type: 'email.delivered', created_at: at, data: { ...data, from } },
        sender
      )
    ).not.toBeNull();
  }
  for (const from of [
    undefined,
    'sender@other.test',
    'other@example.test',
    'SENDER@example.test',
    'fake <sender@example.test>, other@example.test',
    'bad\n <sender@example.test>',
    ['sender@example.test'],
    'sender@example.test;',
  ]) {
    expect(
      projectDeliveryReceipt(
        { type: 'email.delivered', created_at: at, data: { ...data, from } },
        sender
      )
    ).toBeNull();
  }
});

test('bounds actual bytes in a streamed request with no declared content length', async () => {
  const size = 64 * 1024;
  const makeRequest = (bytes: Uint8Array[]) =>
    new Request('https://fixture.example.test/webhook', {
      method: 'POST',
      body: new ReadableStream({
        start(controller) {
          bytes.forEach((chunk) => controller.enqueue(chunk));
          controller.close();
        },
      }),
      duplex: 'half',
    } as RequestInit);
  const unicode = new TextEncoder().encode('é'.repeat(size / 2));
  expect(
    await readWebhookBody(makeRequest([unicode.slice(0, 5), unicode.slice(5)]))
  ).toBe('é'.repeat(size / 2));
  const oversized = await readWebhookBody(
    makeRequest([unicode, new Uint8Array([0x61])])
  );
  expect(oversized).toBeInstanceOf(Response);
  expect((oversized as Response).status).toBe(413);
  const malformed = await readWebhookBody(
    makeRequest([new Uint8Array([0xff])])
  );
  expect((malformed as Response).status).toBe(400);
});
