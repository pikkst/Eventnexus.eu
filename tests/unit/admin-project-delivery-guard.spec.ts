import { expect, test } from '@playwright/test';
import {
  attemptDraftDelivery,
  SAFE_RETRY_MS,
  type DeliveryStore,
  type DraftMailProvider,
  type FrozenMessage,
} from '../../src/lib/admin/project-delivery-guard';

const id = 'a0fab056-51c7-4744-aa02-cf749b459707';
const message = Object.freeze({
  from: 'sender@example.test',
  to: 'recipient@example.test',
  subject: 'Synthetic subject',
  text: 'Synthetic body',
});
const START = 1_800_000_000_000;
type State = Parameters<DeliveryStore['settle']>[2];

function fixture() {
  let time = START;
  let held = false;
  let settled: State | undefined;
  let failSettle = false;
  let failClaim = false;
  const claims: string[] = [];
  const calls: { key: string; payload: FrozenMessage }[] = [];
  const accepted = new Map<string, string>();
  let replyMode: 'lose-first-reply' | 'reject' | 'accept' = 'accept';
  const store: DeliveryStore = {
    async claim(draftId) {
      claims.push(draftId);
      if (failClaim) throw new Error('test store unavailable');
      if (held) return { kind: 'busy' };
      if (settled?.kind === 'accepted') return { kind: 'already_accepted' };
      held = true;
      return {
        kind: 'claimed',
        token: 'lease',
        firstAttemptAt: START,
        claimUntil: time + 60_000,
        previouslyUncertain: settled?.kind === 'unknown',
        message,
      };
    },
    async settle(_id, _token, state) {
      if (failSettle) throw new Error('test write lost');
      settled = state;
      held = false;
      return true;
    },
  };
  const provider: DraftMailProvider = {
    async submit(payload, key) {
      calls.push({ key, payload });
      if (replyMode === 'reject') return { kind: 'rejected' };
      if (accepted.has(key))
        return { kind: 'accepted', providerId: accepted.get(key)! };
      accepted.set(key, 'provider-test-1');
      if (replyMode === 'lose-first-reply')
        throw new Error('test response lost');
      return { kind: 'accepted', providerId: 'provider-test-1' };
    },
  };
  return {
    call: (draftId = id) =>
      attemptDraftDelivery(draftId, { store, provider, now: () => time }),
    expire: () => {
      time = START + SAFE_RETRY_MS;
    },
    skewTime: () => {
      time = START - 1;
    },
    mode: (mode: typeof replyMode) => {
      replyMode = mode;
    },
    failSettle: () => {
      failSettle = true;
    },
    failClaim: () => {
      failClaim = true;
    },
    calls,
    claims,
    accepted,
    state: () => settled,
  };
}

test('retries a lost reply using one provider key and exact payload', async () => {
  const f = fixture();
  f.mode('lose-first-reply');
  expect(await f.call()).toEqual({
    kind: 'unknown',
    reason: 'response_uncertain',
  });
  expect(await f.call()).toEqual({
    kind: 'accepted',
    providerId: 'provider-test-1',
  });
  expect(f.calls).toHaveLength(2);
  expect(f.calls[0]).toEqual(f.calls[1]);
  expect(f.accepted.size).toBe(1);
  expect(await f.call()).toEqual({ kind: 'already_accepted' });
  expect(f.calls).toHaveLength(2);
});

test('refuses to contact provider after the safe retry window or with a backwards clock', async () => {
  const f = fixture();
  f.mode('lose-first-reply');
  await f.call();
  f.expire();
  expect(await f.call()).toEqual({
    kind: 'unknown',
    reason: 'retry_window_elapsed',
  });
  expect(f.calls).toHaveLength(1);
  const skew = fixture();
  skew.skewTime();
  expect(await skew.call()).toEqual({
    kind: 'unknown',
    reason: 'retry_window_elapsed',
  });
  expect(skew.calls).toHaveLength(0);
});

test('keeps an uncertain first send unknown even if the retry is rejected', async () => {
  const f = fixture();
  f.mode('lose-first-reply');
  await f.call();
  f.mode('reject');
  expect(await f.call()).toEqual({
    kind: 'unknown',
    reason: 'response_uncertain',
  });
  const first = fixture();
  first.mode('reject');
  expect(await first.call()).toEqual({ kind: 'rejected' });
});

test('does not contact the provider without a durable claim and does not retry when settlement fails', async () => {
  const f = fixture();
  f.failClaim();
  expect(await f.call()).toEqual({ kind: 'unavailable' });
  expect(f.calls).toHaveLength(0);
  const lost = fixture();
  lost.failSettle();
  expect(await lost.call()).toEqual({
    kind: 'unknown',
    reason: 'response_uncertain',
  });
  expect(lost.calls).toHaveLength(1);
  expect(lost.state()).toBeUndefined();
});

test('concurrent callers use one claim and an invalid ID is never claimed', async () => {
  const f = fixture();
  expect(await f.call('bad-id')).toEqual({ kind: 'unavailable' });
  expect(f.claims).toHaveLength(0);
  const results = await Promise.all([f.call(), f.call()]);
  expect(results.map(({ kind }) => kind).sort()).toEqual(['accepted', 'busy']);
  expect(f.calls).toHaveLength(1);
});
