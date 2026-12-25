import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseEuroCents,
  decodeComposerResponse,
} from '../../src/lib/admin/project-quote-composer.client.ts';

test('EUR decimal parser uses exact cents, never floating point or rounding', () => {
  for (const [raw, cents] of [
    ['0.01', '1'],
    [' 0,1 ', '10'],
    ['1250,07', '125007'],
    ['1250', '125000'],
    ['9999999999.99', '999999999999'],
  ])
    assert.equal(parseEuroCents(raw), cents, raw);
  for (const raw of [
    '0',
    '0.00',
    '-1',
    '1e3',
    '1.000',
    '1,000',
    '01',
    '1.',
    '1,',
    '1.2.3',
    '1,000.00',
    '10 000',
    '10000000000',
    'Infinity',
    'NaN',
    '€1',
    '',
  ])
    assert.equal(parseEuroCents(raw), null, raw);
});

test('accept only exact server-selected mint and expected save responses', () => {
  const token = 'A0FAB056-51C7-4744-AA02-CF749B459708';
  assert.deepEqual(
    decodeComposerResponse(200, { kind: 'minted', token }, 'mint', 0),
    { kind: 'minted', token: token.toLowerCase() }
  );
  assert.deepEqual(
    decodeComposerResponse(200, { kind: 'saved', version: 3 }, 'save', 2),
    { kind: 'saved', version: 3 }
  );
  for (const value of [
    { kind: 'minted', token: 'bad' },
    { kind: 'minted', token, actor: 'bad' },
    { kind: 'saved', version: 3 },
    null,
    [],
  ])
    assert.deepEqual(decodeComposerResponse(200, value, 'mint', 0), {
      kind: 'ambiguous',
    });
  for (const value of [
    { kind: 'saved', version: 2 },
    { kind: 'saved', version: '3' },
    { kind: 'saved', version: 3, token },
    { kind: 'minted', token },
  ])
    assert.deepEqual(decodeComposerResponse(200, value, 'save', 2), {
      kind: 'ambiguous',
    });
});

test('loss and unknown response do not imply non-commit; exact denials stop', () => {
  for (const [status, kind] of [
    [400, 'invalid'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [409, 'stale'],
    [409, 'held'],
    [409, 'busy'],
    [409, 'conflict'],
  ]) {
    assert.deepEqual(decodeComposerResponse(status, { kind }, 'save', 0), {
      kind: 'stopped',
    });
  }
  for (const [status, payload] of [
    [503, { kind: 'unavailable' }],
    [500, { kind: 'saved', version: 1 }],
    [200, { kind: 'held' }],
    [409, { kind: 'conflict', actor: 'bad' }],
    [409, { kind: ['held'] }],
    [302, null],
    [404, { error: 'unknown' }],
  ]) {
    assert.deepEqual(decodeComposerResponse(status, payload, 'save', 0), {
      kind: 'ambiguous',
    });
  }
});
