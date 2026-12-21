import { expect, test } from '@playwright/test';
import { projectDeliveryReceipt } from '../../src/lib/webhooks/project-delivery-receipt';

const id = '56761188-7520-42d8-8898-ff6fc54ce618';
const at = '2026-07-08T23:41:12.126Z';
const recipient = 'project@example.test';
const data = {
  email_id: id,
  to: [recipient],
  subject: 'Private text',
  from: 'sender@example.test',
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
      projectDeliveryReceipt({ type: 'email.' + state, created_at: at, data })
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
    expect(projectDeliveryReceipt({ type, created_at: at, data })).toBeNull();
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
      projectDeliveryReceipt({
        type: 'email.delivered',
        created_at: at,
        data: invalid,
      })
    ).toBeNull();
  }
  expect(
    projectDeliveryReceipt({
      type: 'email.delivered',
      created_at: 'yesterday',
      data,
    })
  ).toBeNull();
  expect(
    projectDeliveryReceipt({
      type: 'email.delivered',
      created_at: at,
      data: [data],
    })
  ).toBeNull();
});
