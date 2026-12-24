/** Local synthetic transport only. Runs exact isolated candidate, not SMTP. */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import {
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  configuration,
  classify,
  readBounded,
  windowOpen,
  MAX_BYTES,
} from './direct-mx-smoke/decision.mjs';
process.env.WRANGLER_SEND_METRICS = 'false';
const { Miniflare, convertV4MiniflareOptions } = await import('miniflare');

const root = fileURLToPath(new URL('./direct-mx-smoke/', import.meta.url));
const config = JSON.parse(readFileSync(join(root, 'wrangler.json'), 'utf8'));
const id = '0123456789abcdef0123456789abcdef';
const vars = {
  SMOKE_ARMED: 'true',
  SMOKE_FROM: 'sender@example.test',
  SMOKE_TO: 'proof-' + id + '@rootwise.site',
  SMOKE_SUBJECT: 'ADM-006 proof ' + id,
  SMOKE_NOT_BEFORE: String(Date.now() - 1000),
};
const c = configuration(vars);
const pass = 'mx.cloudflare.net; dmarc=pass header.from=example.test';
const fail = 'mx.cloudflare.net; dmarc=fail header.from=example.test';
const mime = (
  auth = pass,
  extra = [],
  from = vars.SMOKE_FROM,
  subject = vars.SMOKE_SUBJECT,
  body = 'Synthetic only'
) =>
  Buffer.from(
    [
      ...(auth === null ? [] : ['Authentication-Results: ' + auth]),
      ...extra,
      'From: ' + from,
      'To: unrelated@example.test',
      'Subject: ' + subject,
      'Message-ID: <synthetic@example.test>',
      'Content-Type: text/plain',
      '',
      body,
    ].join('\r\n'),
    'utf8'
  );

test('configuration is inert and strictly isolated to one literal challenge', () => {
  assert.equal(configuration(config.vars), null);
  for (const change of [
    { SMOKE_ARMED: 'false' },
    { SMOKE_FROM: 'a,b@example.test' },
    { SMOKE_FROM: vars.SMOKE_FROM + '\n' },
    { SMOKE_TO: vars.SMOKE_TO + '\n' },
    { SMOKE_NOT_BEFORE: vars.SMOKE_NOT_BEFORE + '\n' },
    { SMOKE_TO: 'proof-' + id + '@eventnexus.eu' },
    { SMOKE_TO: '*@rootwise.site' },
    { SMOKE_SUBJECT: 'wrong' },
    { SMOKE_NOT_BEFORE: 'NaN' },
    { SMOKE_NOT_BEFORE: Date.now() },
  ])
    assert.equal(configuration({ ...vars, ...change }), null);
  assert.equal(windowOpen(c, c.start - 1), false);
  assert.equal(windowOpen(c, c.start), true);
  assert.equal(windowOpen(c, c.end - 1), true);
  assert.equal(windowOpen(c, c.end), false);
  assert.equal(c.end - c.start, 1800000);
  assert.equal(c.expiry - c.start, 86400000);
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.equal(config.observability.enabled, false);
  assert.deepEqual(config.durable_objects.bindings, [
    { name: 'SINK', class_name: 'SmokeMarker' },
  ]);
  assert.deepEqual(config.migrations, [
    { tag: 'v1', new_sqlite_classes: ['SmokeMarker'] },
  ]);
  for (const key of [
    'routes',
    'route',
    'services',
    'send_email',
    'kv_namespaces',
    'd1_databases',
    'r2_buckets',
    'secrets_store_secrets',
    'triggers',
  ])
    assert.equal(Object.hasOwn(config, key), false);
});

test('first ordered result only; strict challenge; no authenticated mailbox claim', () => {
  assert.equal(classify(mime(), c), 'provider_domain_candidate');
  assert.equal(
    classify(mime(pass, [], 'Example Person <' + vars.SMOKE_FROM + '>'), c),
    'provider_domain_candidate'
  );
  assert.equal(
    classify(
      mime(pass, [], '=?UTF-8?Q?Example_Person?= <' + vars.SMOKE_FROM + '>'),
      c
    ),
    'provider_domain_candidate'
  );
  assert.equal(
    classify(mime(pass, [], '"Example Person" <' + vars.SMOKE_FROM + '>'), c),
    'provider_domain_candidate'
  );
  assert.equal(
    classify(mime(pass, [], 'A <' + vars.SMOKE_FROM + '>, b@example.test'), c),
    'reject'
  );
  assert.equal(
    classify(mime(pass, [], 'A (comment) <' + vars.SMOKE_FROM + '>'), c),
    'reject'
  );
  assert.equal(
    classify(mime(pass, [], 'A <' + vars.SMOKE_FROM + '> trailing'), c),
    'reject'
  );
  assert.equal(
    classify(mime(fail, ['Authentication-Results: ' + pass]), c),
    'reject'
  );
  assert.equal(
    classify(
      mime('untrusted.example; dmarc=pass header.from=example.test', [
        'Authentication-Results: ' + pass,
      ]),
      c
    ),
    'authentication_unavailable'
  );
  assert.equal(classify(mime(null), c), 'authentication_unavailable');
  assert.equal(
    classify(mime('mx.cloudflare.net; dmarc=pass header.from=evil.test'), c),
    'reject'
  );
  assert.equal(
    classify(mime(pass + '; dmarc=pass header.from=example.test'), c),
    'authentication_unavailable'
  );
  assert.equal(classify(mime(pass, ['From: ' + vars.SMOKE_FROM]), c), 'reject');
  assert.equal(
    classify(mime(pass, ['Subject: ' + vars.SMOKE_SUBJECT]), c),
    'reject'
  );
  assert.equal(classify(mime(pass, [], 'other@example.test'), c), 'reject');
  assert.equal(classify(mime(pass, [], vars.SMOKE_FROM, 'wrong'), c), 'reject');
  assert.equal(
    classify(
      mime(
        pass,
        [],
        vars.SMOKE_FROM,
        vars.SMOKE_SUBJECT,
        'x'.repeat(MAX_BYTES)
      ),
      c
    ),
    'reject'
  );
  assert.equal(classify(mime(pass, ['X-Note: ö']), c), 'reject');
  assert.equal(classify(mime(pass, ['Invalid']), c), 'reject');
  assert.equal(
    classify(
      mime(
        pass,
        Array.from({ length: 101 }, (_, i) => 'X-' + i + ': x')
      ),
      c
    ),
    'reject'
  );
  assert.equal(
    classify(mime(pass, ['X-Long: ' + 'x'.repeat(1000)]), c),
    'reject'
  );
});

test('stream length and bounds fail closed', async () => {
  const stream = (chunks) =>
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    });
  assert.deepEqual(
    await readBounded(stream([new Uint8Array([1]), new Uint8Array([2])]), 2),
    new Uint8Array([1, 2])
  );
  assert.equal(await readBounded(stream([new Uint8Array([1, 2])]), 1), null);
  assert.equal(await readBounded(stream([new Uint8Array([1])]), 2), null);
  assert.equal(await readBounded(stream(['a']), 1), null);
  assert.equal(await readBounded(null, MAX_BYTES + 1), null);
});

function local(opts, persistence) {
  return new Miniflare(
    convertV4MiniflareOptions({
      modules: [
        { type: 'ESModule', path: join(root, 'index.mjs') },
        { type: 'ESModule', path: join(root, 'decision.mjs') },
      ],
      modulesRoot: root,
      name: 'eventnexus-direct-mx-smoke-fixture',
      compatibilityDate: config.compatibility_date,
      host: '127.0.0.1',
      port: 0,
      unsafeTriggerHandlers: true,
      resourcePersistencePath: persistence,
      durableObjects: { SINK: { className: 'SmokeMarker', useSQLite: true } },
      bindings: opts,
    })
  );
}
async function send(
  mf,
  raw = mime(),
  from = vars.SMOKE_FROM,
  to = vars.SMOKE_TO
) {
  const u = new URL('/cdn-cgi/local/email', await mf.ready);
  u.searchParams.set('from', from);
  u.searchParams.set('to', to);
  const r = await fetch(u, { method: 'POST', body: raw });
  const reply = await r.text();
  assert.ok([200, 400].includes(r.status), reply);
  if (r.status === 400)
    assert.match(reply, /Isolated smoke message not accepted/);
}
function rows(persistence) {
  const found = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && entry.name.endsWith('.sqlite')) {
        const db = new DatabaseSync(path, { readOnly: true });
        try {
          if (
            db
              .prepare(
                "SELECT name FROM sqlite_master WHERE type='table' AND name='smoke_marker'"
              )
              .get()
          ) {
            found.push(
              ...db
                .prepare('SELECT * FROM smoke_marker')
                .all()
                .map((row) => ({ ...row }))
            );
          }
        } finally {
          db.close();
        }
      }
    }
  }
  walk(persistence);
  return found;
}
test('exact candidate handles only one synthetic email and stores only terminal metadata', async () => {
  const persistence = mkdtempSync(
    join(tmpdir(), 'eventnexus-direct-mx-smoke-')
  );
  let mf;
  try {
    mf = local(config.vars, persistence);
    await send(mf);
    await mf.dispose();
    mf = undefined;
    assert.deepEqual(rows(persistence), []);
    mf = local(vars, persistence);
    for (const path of [
      '/',
      '/inspect',
      '/record',
      '/record/provider_domain_candidate',
      '/record/authentication_unavailable',
      '/alarm-fixture',
    ]) {
      const r = await fetch(new URL(path, await mf.ready), {
        method: 'POST',
        body: 'provider_domain_candidate',
      });
      assert.equal(r.status, 404);
    }
    await send(mf, mime(), 'other@example.test');
    await send(mf, mime(), vars.SMOKE_FROM, vars.SMOKE_TO + '.invalid');
    await send(mf, mime(pass, [], vars.SMOKE_FROM, 'wrong'));
    await send(mf, mime(fail, ['Authentication-Results: ' + pass]));
    await mf.dispose();
    mf = undefined;
    assert.deepEqual(rows(persistence), []);
    mf = local(vars, persistence);
    await Promise.all([send(mf), send(mf), send(mf)]);
    await mf.dispose();
    mf = undefined;
    const records = rows(persistence);
    assert.equal(records.length, 1);
    assert.equal(records[0].outcome, 'provider_domain_candidate');
    assert.equal(records[0].mailbox_verified, 0);
    assert.equal(records[0].expires_at, c.expiry);
    assert.ok(
      records[0].recorded_at >= c.start && records[0].recorded_at < c.end
    );
    assert.deepEqual(Object.keys(records[0]).sort(), [
      'expires_at',
      'mailbox_verified',
      'outcome',
      'recorded_at',
      'singleton',
    ]);
    mf = local(vars, persistence);
    await send(mf, mime(null));
    await mf.dispose();
    mf = undefined;
    assert.deepEqual(rows(persistence), records);
  } finally {
    try {
      if (mf) await mf.dispose();
    } finally {
      const verified = realpathSync(persistence);
      assert.equal(dirname(verified), realpathSync(tmpdir()));
      assert.ok(basename(verified).startsWith('eventnexus-direct-mx-smoke-'));
      rmSync(verified, { recursive: true, force: true });
    }
  }
});

test('exact candidate terminal unavailable outcome and closed window', async () => {
  const persistence = mkdtempSync(
    join(tmpdir(), 'eventnexus-direct-mx-smoke-')
  );
  let mf;
  try {
    mf = local(
      { ...vars, SMOKE_NOT_BEFORE: String(Date.now() - 1800001) },
      persistence
    );
    await send(mf);
    await mf.dispose();
    mf = undefined;
    assert.deepEqual(rows(persistence), []);
    mf = local(vars, persistence);
    await send(mf, mime(null));
    await mf.dispose();
    mf = undefined;
    const records = rows(persistence);
    assert.equal(records.length, 1);
    assert.equal(records[0].outcome, 'authentication_unavailable');
    assert.equal(records[0].mailbox_verified, 0);
    mf = local(vars, persistence);
    await send(mf);
    await mf.dispose();
    mf = undefined;
    assert.deepEqual(rows(persistence), records);
  } finally {
    try {
      if (mf) await mf.dispose();
    } finally {
      const verified = realpathSync(persistence);
      assert.equal(dirname(verified), realpathSync(tmpdir()));
      assert.ok(basename(verified).startsWith('eventnexus-direct-mx-smoke-'));
      rmSync(verified, { recursive: true, force: true });
    }
  }
});
