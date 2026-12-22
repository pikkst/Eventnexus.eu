import { expect, test } from '@playwright/test';
import {
  readCustomerConfirmation,
  attemptConfirmedCustomerSend,
} from '../../src/lib/admin/project-customer-send';
import { customerSendEnabled } from '../../src/lib/admin/project-customer-drafts';
import { createProjectDeliveryStore } from '../../src/lib/admin/project-delivery-rpc';
const draftId = 'a0fab056-51c7-4744-aa02-cf749b459707';
const projectId = '4902cb9d-5eca-4094-bc76-f9c9824a8594';
const adminId = '3de8ca2f-5962-4c33-9c10-66baf114ffdf';
const token = '27fe453d-dffd-4f82-a2b4-9dc8b3031b18';
const now = 1_800_000_000_000;
const sender = 'sender@example.test';
const confirmation = {
  to: 'recipient@example.test',
  subject: 'Subject',
  text: 'Line 1\nLine 2',
};
const frozen = { from: sender, ...confirmation };
test('send gate requires both exact flags, no mock or internal smoke', () => {
  const flags = {
    EVENTNEXUS_PROJECT_MAIL_CLIENT_ENABLED: 'true',
    EVENTNEXUS_PROJECT_MAIL_SEND_ENABLED: 'true',
  };
  expect(customerSendEnabled({})).toBe(false);
  expect(
    customerSendEnabled({ ...flags, EVENTNEXUS_PROJECT_MAIL_SEND_ENABLED: '1' })
  ).toBe(false);
  expect(customerSendEnabled({ ...flags, SUPABASE_MOCK_MODE: 'true' })).toBe(
    false
  );
  expect(
    customerSendEnabled({
      ...flags,
      EVENTNEXUS_PROJECT_MAIL_TEST_ENABLED: 'true',
    })
  ).toBe(false);
  expect(customerSendEnabled(flags)).toBe(true);
});
test('confirmation parser rejects unexpected keys and preserves exact content', async () => {
  const request = (body: URLSearchParams, confirm = true) =>
    new Request('https://example.test', {
      method: 'POST',
      headers: confirm ? { 'x-eventnexus-confirm': 'send-customer-draft' } : {},
      body,
    });
  expect(
    await readCustomerConfirmation(request(new URLSearchParams(confirmation)))
  ).toEqual(confirmation);
  expect(
    await readCustomerConfirmation(
      request(new URLSearchParams(confirmation), false)
    )
  ).toBeNull();
  expect(
    await readCustomerConfirmation(
      request(new URLSearchParams({ ...confirmation, from: sender }))
    )
  ).toBeNull();
  const duplicate = new URLSearchParams(confirmation);
  duplicate.append('to', 'other@example.test');
  expect(await readCustomerConfirmation(request(duplicate))).toBeNull();
  expect(
    await readCustomerConfirmation(
      request(
        new URLSearchParams({ ...confirmation, text: 'x'.repeat(100001) })
      )
    )
  ).toBeNull();
});
test('exact claimed tuple reaches injected provider once; stale, mismatch and replay never do', async () => {
  for (const variant of [
    'exact',
    'recipient',
    'subject',
    'body',
    'sender',
    'uncertain',
    'stale',
    'already',
    'busy',
  ] as const) {
    const calls: string[] = [];
    let submissions = 0;
    const store = createProjectDeliveryStore(
      async (name, args) => {
        calls.push(name);
        if (name === 'settle_project_message_delivery') {
          expect(args.p_token).toBe(token);
          expect(args.p_state).toBe(
            variant === 'exact' ? 'accepted' : 'unknown'
          );
          return { data: true, error: null };
        }
        expect(name).toBe('claim_customer_project_message_delivery');
        expect(args).toEqual({
          p_project_id: projectId,
          p_message_id: draftId,
          p_actor_id: adminId,
          p_from: sender,
          p_confirmed_to: confirmation.to,
          p_confirmed_subject: confirmation.subject,
          p_confirmed_body: confirmation.text,
        });
        if (variant === 'stale')
          return { data: { kind: 'confirmation_changed' }, error: null };
        if (variant === 'already')
          return { data: { kind: 'already_accepted' }, error: null };
        if (variant === 'busy') return { data: { kind: 'busy' }, error: null };
        const message = { ...frozen };
        if (variant === 'recipient') message.to = 'other@example.test';
        if (variant === 'subject') message.subject = 'Other';
        if (variant === 'body') message.text = 'Other';
        if (variant === 'sender') message.from = 'other@example.test';
        return {
          data: {
            kind: 'claimed',
            token,
            firstAttemptAt: now,
            claimUntil: now + 60000,
            previouslyUncertain: variant === 'uncertain',
            message,
          },
          error: null,
        };
      },
      { projectId, adminId, sender, confirmation }
    );
    const result = await attemptConfirmedCustomerSend(
      draftId,
      confirmation,
      sender,
      {
        store,
        now: () => now,
        provider: {
          async submit(msg, key) {
            submissions++;
            expect(msg).toEqual(frozen);
            expect(key).toBe('eventnexus/project-draft/' + draftId);
            return { kind: 'accepted', providerId: 'synthetic-1' };
          },
        },
      }
    );
    expect(submissions).toBe(variant === 'exact' ? 1 : 0);
    const expected =
      (
        {
          exact: 'accepted',
          stale: 'confirmation_changed',
          already: 'already_accepted',
          busy: 'busy',
          uncertain: 'needs_reconciliation',
        } as Record<string, string>
      )[variant] ?? 'unknown';
    expect(result.kind).toBe(expected);
    expect(calls.length).toBe(
      ['exact', 'recipient', 'subject', 'body', 'sender'].includes(variant)
        ? 2
        : 1
    );
  }
});
