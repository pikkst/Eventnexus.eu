/**
 * Synthetic, local-only durable SMTP envelope and replay proof.
 * Run after npm ci. This is not a deployable handler or sender-auth adapter.
 * No real message, credentials, DNS, production DB, provider or mail send.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv[2] !== '--local-child') {
  const persistence = mkdtempSync(join(tmpdir(), 'eventnexus-sink-proof-'));
  try {
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(import.meta.url), '--local-child', persistence],
      {
        encoding: 'utf8',
        timeout: 90000,
        env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
      }
    );
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /^PROOF durable_sink_verified$/m);
    const decisions = [
      ...result.stdout.matchAll(
        /^PROOF (envelope_rejected|auth_rejected|size_rejected)$/gm
      ),
    ]
      .map((match) => match[1])
      .sort();
    assert.deepEqual(
      decisions,
      [
        ...Array(4).fill('envelope_rejected'),
        ...Array(3).fill('auth_rejected'),
        'size_rejected',
      ].sort()
    );
    console.log(
      '17/17 synthetic email invocations verified with durable state and explicit reject markers'
    );
  } finally {
    rmSync(persistence, { recursive: true, force: true });
  }
} else {
  const { Miniflare, convertV4MiniflareOptions } = await import('miniflare');
  const recipient = 'replies@eventnexus.example';
  const sender = 'sender@example.test';
  const other = 'other@example.test';
  const mime = (body, extra = []) =>
    [
      'From: ' + sender,
      'To: ' + other,
      'Subject: Synthetic test',
      'Message-ID: <synthetic@example.test>',
      'Content-Type: text/plain',
      ...extra,
      '',
      body,
    ].join('\r\n');
  const first = mime('First synthetic message');
  const second = mime('Second message with the same Message-ID');
  const rollback = mime('Synthetic transaction failure');
  const lostAck = mime('Synthetic lost acknowledgement');
  const forgedTo = mime(
    'MIME recipient cannot authorize another envelope'
  ).replace('To: ' + other, 'To: ' + recipient);
  const spoof = mime('Untrusted header assertions', [
    'Authentication-Results: eventnexus.example; dkim=pass; spf=pass; dmarc=pass',
    'Received-SPF: pass',
    'X-Authenticated-Sender: ' + sender,
  ]);
  const digest = (value) => createHash('sha256').update(value).digest('hex');
  const key = (body) =>
    digest(JSON.stringify([sender, recipient, digest(body)]));
  const oversized = mime('x'.repeat(65537));
  const allowed = [first, second, rollback, lostAck, forgedTo, oversized].map(
    key
  );

  // This entire worker exists only in this test process, with test-only exact
  // fingerprints delivered by the harness. Headers never supply attestation.
  const worker = `
    import { DurableObject } from 'cloudflare:workers';
    const encoder = new TextEncoder();
    const sha = async (data) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
      (b) => b.toString(16).padStart(2, '0')).join('');
    const keyOf = async (from, to, bytes) => sha(encoder.encode(JSON.stringify([from, to, await sha(bytes)])));
    async function readBounded(message) {
      if (!Number.isSafeInteger(message.rawSize) || message.rawSize < 1 || message.rawSize > 65536) return null;
      const reader = message.raw.getReader();
      const raw = new Uint8Array(message.rawSize);
      let offset = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!(value instanceof Uint8Array) || offset + value.length > raw.length) {
            await reader.cancel();
            return null;
          }
          raw.set(value, offset);
          offset += value.length;
        }
      } finally { reader.releaseLock(); }
      return offset === raw.length ? raw : null;
    }
    export class ProofSink extends DurableObject {
      async fetch(request) {
        const path = new URL(request.url).pathname;
        if (request.method === 'GET' && path === '/inspect') {
          const rows = await this.ctx.storage.list();
          const result = [];
          for (const [key, row] of rows) {
            result.push({key, from: row.from, to: row.to, size: row.raw.byteLength,
              rawHash: await sha(row.raw), source: row.source});
          }
          return Response.json(result.sort((a,b) => a.key.localeCompare(b.key)));
        }
        if (request.method !== 'POST' || path !== '/store') return new Response(null, {status: 404});
        const raw = new Uint8Array(await request.arrayBuffer());
        const from = request.headers.get('x-proof-envelope-from');
        const to = request.headers.get('x-proof-envelope-to');
        if (from !== this.env.EXPECTED_FROM || to !== this.env.EXPECTED_TO || raw.length < 1 || raw.length > 65536) {
          return new Response(null, {status: 400});
        }
        const key = await keyOf(from, to, raw);
        if (!Array.isArray(this.env.SYNTHETIC_ATTESTATIONS) || !this.env.SYNTHETIC_ATTESTATIONS.includes(key)) return new Response(null, {status: 403});
        const created = await this.ctx.storage.transaction(async (txn) => {
          if (await txn.get(key)) return false;
          await txn.put(key, {from, to, raw, source: 'synthetic-fixture-only'});
          // Simulate an interrupted transaction after its tentative write.
          if (key === this.env.ROLLBACK_KEY) throw new Error('Synthetic transaction interruption');
          return true;
        });
        return new Response(null, {status: created ? 201 : 200});
      }
    }
    export default {
      fetch() { return new Response(null, {status: 404}); },
      async email(message, env) {
        if (message.to !== env.EXPECTED_TO || message.from !== env.EXPECTED_FROM) {
          console.log('PROOF envelope_rejected');
          message.setReject('Envelope rejected');
          return;
        }
        const raw = await readBounded(message);
        if (raw === null) { console.log('PROOF size_rejected'); message.setReject('Message size rejected'); return; }
        const key = await keyOf(message.from, message.to, raw);
        // Missing out-of-band proof always denies. No actual SPF/DKIM/DMARC
        // assertion is made by this harness, including for accepted fixtures.
        if (!Array.isArray(env.SYNTHETIC_ATTESTATIONS) || !env.SYNTHETIC_ATTESTATIONS.includes(key)) {
          console.log('PROOF auth_rejected');
          message.setReject('No synthetic attestation');
          return;
        }
        const sink = env.SINK.get(env.SINK.idFromName(env.EXPECTED_TO));
        const stored = await sink.fetch('https://proof.test/store', {method: 'POST', body: raw,
          headers: {'x-proof-envelope-from': message.from, 'x-proof-envelope-to': message.to}});
        if (stored.status !== 201 && stored.status !== 200) throw new Error('Synthetic sink unavailable');
        if (key === env.LOST_ACK_KEY) throw new Error('Synthetic lost acknowledgement after commit');
      }
    };
  `;

  const persistence = process.argv[3];
  // The persistence directory is a newly generated temp path supplied only by
  // the parent harness. No application or production storage is ever bound.
  assert.ok(persistence);
  const start = (attestations, rollbackKey = '', lostAckKey = '') =>
    new Miniflare(
      convertV4MiniflareOptions({
        modules: true,
        script: worker,
        name: 'eventnexus-local-durable-sink-proof',
        compatibilityDate: '2026-08-11',
        host: '127.0.0.1',
        port: 0,
        unsafeTriggerHandlers: true,
        resourcePersistencePath: persistence,
        durableObjects: { SINK: { className: 'ProofSink', useSQLite: true } },
        bindings: {
          EXPECTED_FROM: sender,
          EXPECTED_TO: recipient,
          ...(attestations === undefined
            ? {}
            : { SYNTHETIC_ATTESTATIONS: attestations }),
          ROLLBACK_KEY: rollbackKey,
          LOST_ACK_KEY: lostAckKey,
        },
      })
    );
  const send = async (
    mf,
    body,
    status = 200,
    from = sender,
    to = recipient
  ) => {
    const url = new URL('/cdn-cgi/local/email', await mf.ready);
    url.searchParams.set('from', from);
    url.searchParams.set('to', to);
    const response = await fetch(url, { method: 'POST', body });
    // Simulator reports handler completion, not actual SMTP status. Durable
    // state, not HTTP 200, proves the expected accept/reject decision here.
    assert.equal(response.status, status);
    await response.text();
  };
  const inspect = async (mf, destination = recipient) => {
    const ns = await mf.getDurableObjectNamespace('SINK');
    const response = await ns
      .get(ns.idFromName(destination))
      .fetch('https://proof.test/inspect');
    assert.equal(response.status, 200);
    return response.json();
  };
  const expectRows = async (mf, messages) => {
    assert.deepEqual(
      await inspect(mf),
      messages
        .map((body) => ({
          key: key(body),
          from: sender,
          to: recipient,
          size: Buffer.byteLength(body),
          rawHash: digest(body),
          source: 'synthetic-fixture-only',
        }))
        .sort((a, b) => a.key.localeCompare(b.key))
    );
    assert.deepEqual(await inspect(mf, other), []);
  };

  let mf = start(undefined);
  try {
    await send(mf, first); // Matching exact envelope, but no attestation.
    await send(mf, spoof); // Forged authentication header assertions.
    await expectRows(mf, []);
  } finally {
    await mf.dispose();
  }

  mf = start(allowed, key(rollback), key(lostAck));
  try {
    const direct = await fetch(new URL('/inspect', await mf.ready));
    assert.equal(direct.status, 404);
    const directWrite = await fetch(new URL('/store', await mf.ready), {
      method: 'POST',
      body: first,
    });
    assert.equal(directWrite.status, 404);
    await send(mf, first, 200, sender, other);
    await send(mf, forgedTo, 200, sender, other);
    await send(mf, first, 200, sender, recipient + '.attacker.test');
    await send(mf, first, 200, other);
    await send(mf, spoof);
    await send(mf, oversized);
    await expectRows(mf, []);
    // Same exact content/envelope concurrently: one atomic durable record.
    await Promise.all([send(mf, first), send(mf, first), send(mf, first)]);
    await expectRows(mf, [first]);
    await send(mf, second); // Same MIME Message-ID, different bytes: new record.
    await expectRows(mf, [first, second]);
    await send(mf, rollback, 500);
    await expectRows(mf, [first, second]);
    await send(mf, lostAck, 500);
    await expectRows(mf, [first, second, lostAck]);
  } finally {
    await mf.dispose();
  }

  // Tear down the runtime completely and re-open the local durable store.
  mf = start(allowed);
  try {
    await expectRows(mf, [first, second, lostAck]);
    await Promise.all([send(mf, lostAck), send(mf, first)]);
    await expectRows(mf, [first, second, lostAck]);
    await send(mf, rollback);
    await expectRows(mf, [first, second, lostAck, rollback]);
  } finally {
    await mf.dispose();
  }
  console.log('PROOF durable_sink_verified');
}
