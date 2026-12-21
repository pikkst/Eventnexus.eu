import { expect, test } from '@playwright/test';
import { attemptDraftDelivery } from '../../src/lib/admin/project-delivery-guard';
import { createProjectDeliveryStore } from '../../src/lib/admin/project-delivery-rpc';

const draftId = 'a0fab056-51c7-4744-aa02-cf749b459707';
const projectId = '4902cb9d-5eca-4094-bc76-f9c9824a8594';
const adminId = '3de8ca2f-5962-4c33-9c10-66baf114ffdf';
const token = '27fe453d-dffd-4f82-a2b4-9dc8b3031b18';
const now = 1_800_000_000_000;
const sender = 'example@example.test';
const message = {
  from: sender,
  to: 'recipient@example.test',
  subject: 'Test',
  text: 'Not a real email',
};

test('passes the server-issued token and exact immutable payload end to end', async () => {
  const calls: unknown[] = [];
  const store = createProjectDeliveryStore(
    async (name, args) => {
      calls.push([name, args]);
      return {
        data:
          name === 'claim_project_message_delivery'
            ? {
                kind: 'claimed',
                token,
                firstAttemptAt: now,
                claimUntil: now + 60_000,
                previouslyUncertain: false,
                message,
              }
            : true,
        error: null,
      };
    },
    { projectId, adminId, sender }
  );
  const result = await attemptDraftDelivery(draftId, {
    store,
    now: () => now,
    provider: {
      async submit(payload, key) {
        expect(payload).toEqual(message);
        expect(key).toBe('eventnexus/project-draft/' + draftId);
        return { kind: 'accepted', providerId: 'test-1' };
      },
    },
  });
  expect(result).toEqual({ kind: 'accepted', providerId: 'test-1' });
  expect(calls).toEqual([
    [
      'claim_project_message_delivery',
      {
        p_project_id: projectId,
        p_message_id: draftId,
        p_actor_id: adminId,
        p_from: sender,
      },
    ],
    [
      'settle_project_message_delivery',
      {
        p_message_id: draftId,
        p_token: token,
        p_state: 'accepted',
        p_provider_id: 'test-1',
        p_unknown_reason: null,
      },
    ],
  ]);
});

test('refuses malformed or expired claims before contacting the provider', async () => {
  let calls = 0;
  for (const claimUntil of [null, now - 1]) {
    const store = createProjectDeliveryStore(
      async () => ({
        data: {
          kind: 'claimed',
          token,
          firstAttemptAt: now - 10_000,
          claimUntil,
          previouslyUncertain: true,
          message,
        },
        error: null,
      }),
      { projectId, adminId, sender }
    );
    const result = await attemptDraftDelivery(draftId, {
      store,
      now: () => now,
      provider: {
        async submit() {
          calls++;
          return { kind: 'unknown' };
        },
      },
    });
    expect(result.kind).toBe(claimUntil === null ? 'unavailable' : 'unknown');
  }
  expect(calls).toBe(0);
});

test('does not claim when server-side sender or actor is invalid', async () => {
  let calls = 0;
  const store = createProjectDeliveryStore(
    async () => {
      calls++;
      return { data: {}, error: null };
    },
    { projectId, adminId: 'not-an-actor', sender }
  );
  expect(await store.claim(draftId, now)).toEqual({ kind: 'unavailable' });
  expect(calls).toBe(0);
});
