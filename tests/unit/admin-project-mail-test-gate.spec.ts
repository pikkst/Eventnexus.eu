import { expect, test } from '@playwright/test';
import {
  attemptConfiguredProjectMailTest,
  readProjectMailTestGate,
} from '../../src/lib/admin/project-mail-test-gate';
import type {
  DeliveryStore,
  DraftMailProvider,
} from '../../src/lib/admin/project-delivery-guard';

const projectId = '4902cb9d-5eca-4094-bc76-f9c9824a8594';
const draftId = 'a0fab056-51c7-4744-aa02-cf749b459707';
const recipient = 'allowed@example.test';
const time = 1_800_000_000_000;
const env = {
  EVENTNEXUS_PROJECT_MAIL_TEST_ENABLED: 'true',
  EVENTNEXUS_PROJECT_MAIL_TEST_PROJECT: projectId,
  EVENTNEXUS_PROJECT_MAIL_TEST_DRAFT: draftId,
  EVENTNEXUS_PROJECT_MAIL_TEST_RECIPIENT: recipient,
};

function fixture(to = recipient) {
  let claims = 0;
  let submissions = 0;
  const store: DeliveryStore = {
    async claim() {
      claims++;
      return {
        kind: 'claimed',
        token: 'test-token',
        firstAttemptAt: time,
        claimUntil: time + 60_000,
        previouslyUncertain: false,
        message: {
          from: 'sender@example.test',
          to,
          subject: 'Test only',
          text: 'Not a real email',
        },
      };
    },
    async settle() {
      return true;
    },
  };
  const provider: DraftMailProvider = {
    async submit() {
      submissions++;
      return { kind: 'accepted', providerId: 'test-1' };
    },
  };
  return {
    store,
    provider,
    now: () => time,
    counts: () => [claims, submissions],
  };
}

test('is off by default and rejects a different fixture before claiming any draft', async () => {
  const f = fixture();
  expect(readProjectMailTestGate({})).toBeNull();
  expect(
    readProjectMailTestGate({
      ...env,
      EVENTNEXUS_PROJECT_MAIL_TEST_RECIPIENT:
        'multiple@example.test,other@example.test',
    })
  ).toBeNull();
  expect(
    await attemptConfiguredProjectMailTest(
      { projectId, draftId },
      { ...f, gate: null }
    )
  ).toEqual({ kind: 'unavailable' });
  expect(
    await attemptConfiguredProjectMailTest(
      { projectId, draftId: projectId },
      { ...f, gate: readProjectMailTestGate(env) }
    )
  ).toEqual({ kind: 'unavailable' });
  expect(f.counts()).toEqual([0, 0]);
});

test('refuses to contact provider when the frozen recipient is not approved', async () => {
  const f = fixture('different@example.test');
  expect(
    await attemptConfiguredProjectMailTest(
      { projectId, draftId },
      { ...f, gate: readProjectMailTestGate(env) }
    )
  ).toEqual({ kind: 'unknown', reason: 'response_uncertain' });
  expect(f.counts()).toEqual([1, 0]);
});

test('passes the configured fixture to the simulated provider exactly once', async () => {
  const f = fixture();
  expect(
    await attemptConfiguredProjectMailTest(
      { projectId, draftId },
      { ...f, gate: readProjectMailTestGate(env) }
    )
  ).toEqual({ kind: 'accepted', providerId: 'test-1' });
  expect(f.counts()).toEqual([1, 1]);
});
