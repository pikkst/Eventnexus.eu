import { expect, test } from '@playwright/test';
import { inboundMetadata } from '../../src/lib/webhooks/inbound-email';
import { readInboundText } from '../../src/lib/admin/inbound-mail-review';

const mailbox = 'admin@example.test';
const id = '00000000-0000-4000-8000-000000000022';
const data = {
  email_id: id,
  from: 'client@example.test',
  to: [mailbox],
  cc: [],
  bcc: [],
  subject: '<script>Unsafe</script>',
  attachments: [],
  headers: { 'x-admin': 'yes' },
};
const event = {
  type: 'email.received',
  created_at: '2026-12-22T18:00:00Z',
  data,
};
const metadata = inboundMetadata(event, mailbox)!;
const admin = { role: 'admin' as const, user: { id: 'fixture-admin' } };
test('inbound metadata isolates exact single mailbox and never persists raw fields', () => {
  expect(
    inboundMetadata(
      { ...event, data: { ...data, from: 'Acme <client@example.test>' } },
      mailbox
    )
  ).toEqual(metadata);
  expect(metadata).toEqual({
    provider_id: id,
    recipient: mailbox,
    sender: 'client@example.test',
    subject: data.subject,
    received_at: event.created_at,
  });
  for (const invalid of [
    { to: ['admin@other.example.test'] },
    { to: ['admin@example.test.evil'] },
    { to: ['other@example.test'] },
    { to: [mailbox, 'other@example.test'] },
    { cc: ['other@example.test'] },
    { bcc: ['other@example.test'] },
    { received_for: ['other@example.test'] },
    { from: 'display <client@example.test>, other@example.test' },
    { email_id: 'bad' },
    { subject: null },
  ]) {
    expect(
      inboundMetadata({ ...event, data: { ...data, ...invalid } }, mailbox)
    ).toBeNull();
  }
  expect(inboundMetadata({ ...event, type: 'email.sent' }, mailbox)).toBeNull();
  expect(
    inboundMetadata(
      { ...event, data: { ...data, subject: 'a'.repeat(513) } },
      mailbox
    )?.subject
  ).toHaveLength(512);
});
test('admin text retrieval uses fixed endpoint and only plain text, ignores HTML and links', async () => {
  const calls: string[] = [];
  const text = '<script>alert(1)</script> https://untrusted.invalid/';
  const fake = (async (input, init) => {
    calls.push(String(input));
    expect(init?.method).toBe('GET');
    expect(init?.redirect).toBe('manual');
    return Response.json({
      object: 'email',
      id,
      to: [mailbox],
      text,
      html: '<img src=x>',
      raw: { download_url: 'https://untrusted.invalid/' },
      attachments: [{ id: 'secret' }],
    });
  }) as typeof fetch;
  expect(await readInboundText(undefined, metadata, 'fake', fake)).toEqual({
    kind: 'unavailable',
  });
  expect(await readInboundText(admin, metadata, undefined, fake)).toEqual({
    kind: 'unavailable',
  });
  expect(calls).toEqual([]);
  expect(await readInboundText(admin, metadata, 'fake', fake)).toEqual({
    kind: 'ok',
    text,
    truncated: false,
  });
  expect(calls).toEqual([
    'https://api.resend.com/emails/receiving/' + id + '?html_format=cid',
  ]);
});
test('provider mismatch, redirect, HTML-only, overly large and unavailable responses fail safely', async () => {
  const base = { object: 'email', id, to: [mailbox], text: 'x' };
  const call = (value: Response) =>
    readInboundText(
      admin,
      metadata,
      'fake',
      (async () => value) as typeof fetch
    );
  for (const bad of [
    { ...base, id: 'other' },
    { ...base, to: ['other@example.test'] },
    { ...base, received_for: ['other@example.test'] },
  ])
    expect(await call(Response.json(bad))).toEqual({ kind: 'unavailable' });
  expect(
    await call(
      new Response(null, {
        status: 302,
        headers: { Location: 'https://untrusted.invalid' },
      })
    )
  ).toEqual({ kind: 'unavailable' });
  expect(await call(new Response(null, { status: 403 }))).toEqual({
    kind: 'unavailable',
  });
  expect(
    await call(Response.json({ ...base, text: null, html: 'not plain' }))
  ).toEqual({ kind: 'no_text' });
  expect(
    await call(Response.json({ ...base, text: 'x'.repeat(16385) }))
  ).toEqual({ kind: 'ok', text: 'x'.repeat(16384), truncated: true });
  expect(
    await call(Response.json({ ...base, html: 'x'.repeat(262145) }))
  ).toEqual({ kind: 'too_large' });
});
