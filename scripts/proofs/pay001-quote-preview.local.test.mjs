import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  projectQuoteFixtureProjection as project,
  renderSyntheticQuotePreview as render,
  syntheticQuoteFixture as fixture,
} from './pay001-quote-preview.local.mjs';

const other = '00000000-0000-4000-8000-000000000999';

test('malformed fixture context denies without throwing or leaking data', () => {
  for (const value of [null, undefined, [], true, 'forged'])
    assert.deepEqual(project(value), { status: 403, kind: 'forbidden' });
});

test('synthetic admin sees latest scope and bounded EUR version metadata only', async () => {
  const f = fixture();
  const p = project(f);
  assert.equal(p.status, 200);
  assert.deepEqual(Object.keys(p).sort(), [
    'hasMore',
    'history',
    'kind',
    'latestScope',
    'status',
  ]);
  assert.deepEqual(Object.keys(p.history[0]).sort(), [
    'recordedAt',
    'total',
    'version',
  ]);
  assert.equal(p.history[0].total, '€3,000.75');
  const html = await render(f).text();
  assert.match(html, /Internal quote drafts/);
  assert.match(
    html,
    /Not an issued quote, invoice, payment request or amount due/
  );
  assert.match(html, /Synthetic project planning/);
  for (const value of [
    f.actor.id,
    f.request.projectId,
    f.request.leadId,
    f.request.generation,
    f.rows[0].intentId,
    f.rows[1].scope,
  ])
    assert.ok(!html.includes(value));
  assert.doesNotMatch(html, /<(?:form|button|input|a|script)\b/i);
});

test('unauthenticated, non-admin, revoked actor and mismatched actor deny with no data', async () => {
  for (const mutate of [
    (f) => {
      f.session = null;
    },
    (f) => {
      f.session.role = 'user';
    },
    (f) => {
      f.actor.role = 'user';
    },
    (f) => {
      f.actor.id = other;
    },
  ]) {
    const f = fixture();
    mutate(f);
    const r = render(f);
    assert.equal(r.status, 403);
    assert.doesNotMatch(
      await r.text(),
      /Synthetic project planning|Version 3|€3,000/
    );
  }
});

test('missing or malformed project/lead/generation fails before showing data', () => {
  for (const key of ['projectId', 'leadId', 'generation']) {
    const f = fixture();
    f.request[key] = 'invalid';
    assert.equal(project(f).status, 404);
  }
  const f = fixture();
  f.binding = null;
  assert.equal(project(f).status, 404);
});

test('coherent binding, detached lead, generation change, restriction or hold is mandatory', async () => {
  for (const mutate of [
    (f) => {
      f.binding.projectId = other;
    },
    (f) => {
      f.binding.leadId = null;
    },
    (f) => {
      f.binding.generation = other;
    },
    (f) => {
      f.binding.readState = 'restricted';
    },
    (f) => {
      f.binding.readState = 'unknown';
    },
    (f) => {
      f.binding.readState = 'held';
    },
  ]) {
    const f = fixture();
    mutate(f);
    const r = render(f);
    assert.equal(r.status, 503);
    assert.doesNotMatch(await r.text(), /Synthetic project planning|Version 3/);
  }
});

test('out-of-binding or malformed rows fail closed instead of filtering or falling back', () => {
  for (const mutate of [
    (f) => {
      f.rows[1].projectId = other;
    },
    (f) => {
      f.rows[1].leadId = other;
    },
    (f) => {
      f.rows[1].generation = other;
    },
    (f) => {
      f.rows[1].currency = 'USD';
    },
    (f) => {
      f.rows[1].version = 3;
    },
    (f) => {
      f.rows.reverse();
    },
    (f) => {
      f.rows[1].scope = ' ';
    },
    (f) => {
      f.rows[1].scope = 'x'.repeat(4001);
    },
    (f) => {
      f.rows[1].totalMinor = 1.5;
    },
    (f) => {
      f.rows[1].totalMinor = 0;
    },
    (f) => {
      f.rows[1].totalMinor = 1000000000000;
    },
    (f) => {
      f.rows[1].recordedAt = 'bad';
    },
    (f) => {
      f.rows[1].recordedAt = '2026-02-31T10:00:00Z';
    },
    (f) => {
      f.rows = null;
    },
  ]) {
    const f = fixture();
    mutate(f);
    assert.deepEqual(project(f), { status: 503, kind: 'unavailable' });
  }
});

test('empty valid history distinct from missing snapshot, no placeholder amount', async () => {
  const f = fixture();
  f.rows = [];
  const r = render(f);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /No internal quote drafts recorded/);
  f.rows = undefined;
  assert.equal(render(f).status, 503);
});

test('pagination bound, metadata only, excess rows fail closed', async () => {
  const f = fixture();
  const row = f.rows[0];
  f.rows = Array.from({ length: 11 }, (_, i) => ({
    ...row,
    version: 11 - i,
    scope: `Fixture scope ${11 - i}`,
  }));
  const p = project(f);
  assert.equal(p.history.length, 10);
  assert.equal(p.hasMore, true);
  assert.equal(p.latestScope, 'Fixture scope 11');
  const html = await render(f).text();
  assert.match(html, /Showing the 10 most recent versions/);
  assert.doesNotMatch(html, /Fixture scope 10/);
  f.rows.push({ ...row, version: 1 });
  assert.equal(project(f).status, 503);
});

test('scope payload escaped as text; no browser action, hyperlink or raw markup', async () => {
  const f = fixture();
  f.rows[0].scope =
    '<img src="https://example.invalid/leak" onerror="alert(1)"> & <script>bad()</script>\n"quoted"';
  const html = await render(f).text();
  assert.match(html, /&lt;img src=&quot;https:\/\/example.invalid\/leak&quot;/);
  assert.match(html, /&amp; &lt;script&gt;bad\(\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<img|<script|<a\b/i);
});

test('all response states are private no-store, no-referrer, noindex and restrictive CSP', () => {
  const valid = fixture();
  const denied = fixture();
  denied.session = null;
  const missing = fixture();
  missing.binding = null;
  const stale = fixture();
  stale.binding.readState = 'held';
  for (const f of [valid, denied, missing, stale]) {
    const r = render(f);
    assert.equal(r.headers.get('Cache-Control'), 'private, no-store');
    assert.equal(r.headers.get('Referrer-Policy'), 'no-referrer');
    assert.match(r.headers.get('X-Robots-Tag'), /noindex/);
    assert.match(
      r.headers.get('Content-Security-Policy'),
      /default-src 'none'/
    );
    assert.match(
      r.headers.get('Content-Security-Policy'),
      /form-action 'none'/
    );
  }
});

test('largest supported exact integer cents displays correctly without floating precision', () => {
  const f = fixture();
  f.rows[0].totalMinor = 999999999999;
  assert.equal(project(f).history[0].total, '€9,999,999,999.99');
  f.rows[0].totalMinor = 1;
  assert.equal(project(f).history[0].total, '€0.01');
});
