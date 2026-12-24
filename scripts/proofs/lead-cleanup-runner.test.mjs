import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cleanupExitCode,
  cleanupLeadBatches,
  retentionCutoff,
} from '../lead-cleanup-runner.mjs';

function batch(deleted, remainingEligible, quoteLinked) {
  return { data: { deleted, remainingEligible, quoteLinked }, error: null };
}

test('retention defaults and validates the whole configured day count', () => {
  const now = new Date('2026-12-24T12:00:00Z');
  assert.equal(retentionCutoff('1', now), '2026-12-23T12:00:00.000Z');
  assert.equal(retentionCutoff(undefined, now), retentionCutoff('1095', now));
  for (const raw of [
    '0',
    '-1',
    '1day',
    '1.5',
    'Infinity',
    '9007199254740991',
  ]) {
    assert.throws(() => retentionCutoff(raw, now));
  }
});

test('continues eligible batches even when a quote-linked hold exists, then fails review', async () => {
  const responses = [batch(100, 1, 2), batch(1, 0, 2)];
  const result = await cleanupLeadBatches(async () => responses.shift());
  assert.deepEqual(result, {
    outcome: 'retention_review_required',
    confirmedDeleted: 101,
    remainingEligible: 0,
    quoteLinked: 2,
  });
  assert.equal(cleanupExitCode(result), 1);
});

test('all eligible processed and no holds is the sole success outcome', async () => {
  const result = await cleanupLeadBatches(async () => batch(1, 0, 0));
  assert.equal(result.outcome, 'complete');
  assert.equal(cleanupExitCode(result), 0);
});

test('busy remaining eligible rows stop the loop without claiming success', async () => {
  let calls = 0;
  const result = await cleanupLeadBatches(async () => {
    calls += 1;
    return batch(0, 3, 1);
  });
  assert.equal(calls, 1);
  assert.equal(result.outcome, 'incomplete');
  assert.equal(cleanupExitCode(result), 1);
});

test('continuous progress is bounded to 100 batches', async () => {
  let calls = 0;
  const result = await cleanupLeadBatches(async () => {
    calls += 1;
    return batch(100, 1, 0);
  });
  assert.equal(calls, 100);
  assert.equal(result.confirmedDeleted, 10000);
  assert.equal(result.outcome, 'incomplete');
  assert.equal(cleanupExitCode(result), 1);
});

test('RPC error, malformed response or exception is unknown with no retry and no sensitive error', async () => {
  for (const response of [
    { data: null, error: { message: 'private scope' } },
    batch(-1, 0, 0),
    batch(101, 0, 0),
    batch(0, null, 0),
    batch(0, 0, '0'),
    null,
    new Error('private email'),
  ]) {
    let calls = 0;
    const result = await cleanupLeadBatches(async () => {
      calls += 1;
      if (calls === 1) return batch(100, 9, 0);
      if (response instanceof Error) throw response;
      return response;
    });
    assert.equal(calls, 2);
    assert.deepEqual(result, { outcome: 'unknown', confirmedDeleted: 100 });
    assert.equal(cleanupExitCode(result), 1);
  }
});
