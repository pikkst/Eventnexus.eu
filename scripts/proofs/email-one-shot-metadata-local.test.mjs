/**
 * Local-only one-message metadata lifecycle proof in Miniflare.
 * No deployable configuration, real recipient, provider, or application data.
 * The inline Worker and DO have only synthetic bindings and test controls.
 */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
process.env.WRANGLER_SEND_METRICS = 'false';
const { Miniflare, convertV4MiniflareOptions } = await import('miniflare');

const MAX_BYTES = 65536;
const MAX_HEADER_BYTES = 16384;
const FROM = 'sender@example.test';
const TO = 'proof-abcdef0123456789abcdef0123456789@eventnexus.example';
const CHALLENGE = 'ADM-006 local only abcdef0123456789abcdef0123456789';
const AUTH_PASS = 'mx.cloudflare.net; dmarc=pass header.from=example.test';
const AUTH_FAIL = 'mx.cloudflare.net; dmarc=fail header.from=example.test';

// Shared exact implementation used by isolated stream tests and inline Worker.
async function readBounded(raw, declaredSize) {
  if (
    !Number.isSafeInteger(declaredSize) ||
    declaredSize < 1 ||
    declaredSize > MAX_BYTES
  ) {
    return null;
  }
  const bytes = new Uint8Array(declaredSize);
  const reader = raw.getReader();
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return offset === bytes.length ? bytes : null;
      if (
        !(value instanceof Uint8Array) ||
        offset + value.length > bytes.length
      ) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, offset);
      offset += value.length;
    }
  } finally {
    reader.releaseLock();
  }
}

function stream(chunks) {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

test('bounded stream reads exact declared length across chunks', async () => {
  const bytes = await readBounded(
    stream([new Uint8Array([1, 2]), new Uint8Array([3])]),
    3
  );
  assert.deepEqual(bytes, new Uint8Array([1, 2, 3]));
});

test('overrun, underrun and malformed chunks deny', async () => {
  assert.equal(await readBounded(stream([new Uint8Array([1, 2])]), 1), null);
  assert.equal(await readBounded(stream([new Uint8Array([1])]), 2), null);
  assert.equal(await readBounded(stream(['not bytes']), 5), null);
});

test('invalid declared size denies before reading stream', async () => {
  for (const size of [0, -1, MAX_BYTES + 1, NaN, 1.5, '2']) {
    assert.equal(await readBounded(null, size), null);
  }
});

test('stream failure propagates rather than becoming a successful receipt', async () => {
  const raw = new ReadableStream({
    start(controller) {
      controller.error(new Error('synthetic stream fault'));
    },
  });
  await assert.rejects(readBounded(raw, 1), /synthetic stream fault/);
});

const worker = `
  import { DurableObject } from 'cloudflare:workers';
  const MAX_BYTES = ${MAX_BYTES};
  const MAX_HEADER_BYTES = ${MAX_HEADER_BYTES};
  const readBounded = ${readBounded.toString()};
  // Deliberately only enough grammar to bind these exact ASCII fixtures.
  // #109 separately exercises a stricter ordered-auth grammar; neither is
  // a production parser. No raw bytes or field values leave this function.
  function fixtureOutcome(bytes, env) {
    let end = -1;
    for (let i=0; i+3 < Math.min(bytes.length,MAX_HEADER_BYTES); i++) {
      if (bytes[i]===13 && bytes[i+1]===10 && bytes[i+2]===13 && bytes[i+3]===10) { end=i; break; }
    }
    if (end < 1) return 'reject';
    const header = bytes.subarray(0,end);
    if (header.some(b => b > 126 || (b < 32 && ![9,10,13].includes(b)))) return 'reject';
    const lines = new TextDecoder().decode(header).split('\\r\\n');
    if (lines.length > 100) return 'reject';
    const fields = [];
    for (const line of lines) {
      if (!line || line.length > 998 || /[\\r\\n]/.test(line)) return 'reject';
      if (/^[ \\t]/.test(line)) {
        const previous=fields.at(-1);
        if (!previous) return 'reject';
        previous.folded=true;
        continue;
      }
      const m=/^([a-z0-9-]+):[ \\t]*(.*)$/i.exec(line);
      if (!m) return 'reject';
      fields.push({name:m[1].toLowerCase(),value:m[2].trim(),folded:false});
    }
    const matches=(name,value)=>{
      const found=fields.filter(f=>f.name===name);
      return found.length===1 && !found[0].folded && found[0].value===value;
    };
    if (!matches('from',env.EXPECTED_FROM) || !matches('subject',env.CHALLENGE)) return 'reject';
    const auth=fields.find(f=>f.name==='authentication-results');
    if (auth && !auth.folded && auth.value===env.FIXTURE_FAIL) return 'reject';
    if (auth && !auth.folded && auth.value===env.FIXTURE_PASS) return 'synthetic_domain_candidate';
    // No claim of authentication. Only the exact challenged synthetic
    // envelope/author/subject can record this terminal diagnostic.
    return 'authentication_unavailable';
  }
  function isOpen(env) {
    return env.LOCAL_PROVENANCE_FIXTURE===true &&
      Number.isSafeInteger(env.FIXTURE_NOW) &&
      Number.isSafeInteger(env.OPEN_UNTIL) &&
      Number.isSafeInteger(env.RETENTION_UNTIL) &&
      env.FIXTURE_NOW < env.OPEN_UNTIL && env.OPEN_UNTIL < env.RETENTION_UNTIL;
  }
  export class MetadataSink extends DurableObject {
    rows() {
      const sql=this.ctx.storage.sql;
      if (!sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='smoke_marker'").toArray().length) return [];
      return sql.exec("SELECT singleton, outcome, mailbox_verified, recorded_at, expires_at FROM smoke_marker").toArray();
    }
    async alarm() {
      if (this.env.FIXTURE_NOW < this.env.RETENTION_UNTIL) {
        // Early/spurious callback cannot erase evidence before the deadline.
        await this.ctx.storage.setAlarm(this.env.RETENTION_UNTIL);
        return;
      }
      await this.ctx.storage.deleteAll();
    }
    async fetch(request) {
      const path=new URL(request.url).pathname;
      // Inspection/clock callback are private synthetic harness controls only.
      // No outer HTTP route and no production Data Studio replacement.
      if (request.method==='GET' && path==='/inspect') {
        return Response.json({rows:this.rows(), alarm:await this.ctx.storage.getAlarm()});
      }
      if (request.method==='POST' && path==='/alarm-fixture') {
        // Invoke the actual alarm method with a synthetic clock; we don't
        // claim to have waited 24 hours for a provider alarm delivery.
        await this.alarm();
        return new Response(null,{status:204});
      }
      if (request.method!=='POST' || path!=='/record') return new Response(null,{status:404});
      if (!isOpen(this.env)) return new Response(null,{status:410});
      const outcome=await request.text();
      if (!['synthetic_domain_candidate','authentication_unavailable'].includes(outcome)) return new Response(null,{status:400});
      if (this.rows().length) return new Response(null,{status:409});
      // Schedule cleanup first. A failed alarm schedule cannot leave a
      // terminal marker lacking a cleanup deadline. Same deadline on races.
      await this.ctx.storage.setAlarm(this.env.RETENTION_UNTIL);
      const inserted=this.ctx.storage.transactionSync(()=>{
        const sql=this.ctx.storage.sql;
        sql.exec("CREATE TABLE IF NOT EXISTS smoke_marker(singleton INTEGER PRIMARY KEY CHECK(singleton=1), outcome TEXT NOT NULL CHECK(outcome IN ('synthetic_domain_candidate','authentication_unavailable')), mailbox_verified INTEGER NOT NULL CHECK(mailbox_verified=0), recorded_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)");
        return sql.exec("INSERT OR IGNORE INTO smoke_marker(singleton,outcome,mailbox_verified,recorded_at,expires_at) VALUES(1,?,0,?,?) RETURNING singleton",outcome,this.env.FIXTURE_NOW,this.env.RETENTION_UNTIL).toArray().length;
      });
      return new Response(null,{status:inserted===1?201:409});
    }
  }
  export default {
    fetch() { return new Response(null,{status:404}); },
    async email(message,env) {
      const reject=(reason)=>{console.log('SMOKE '+reason);message.setReject(reason);};
      if (!isOpen(env)) {reject('window_or_provenance_denied');return;}
      if (message.to!==env.EXPECTED_TO || message.from!==env.EXPECTED_FROM) {reject('envelope_denied');return;}
      const bytes=await readBounded(message.raw,message.rawSize);
      if (!bytes) {reject('size_denied');return;}
      const outcome=fixtureOutcome(bytes,env);
      if (outcome==='reject') {reject('challenge_or_auth_denied');return;}
      const sink=env.SINK.get(env.SINK.idFromName(env.OBJECT_NAME));
      // Never send message fields, bytes, identity, subject or raw hash.
      const result=await sink.fetch('https://proof.test/record',{method:'POST',body:outcome});
      if (result.status===409) {reject('one_shot_consumed');return;}
      if (result.status!==201) throw new Error('Synthetic marker storage unavailable');
      if (outcome==='authentication_unavailable') {reject('authentication_unavailable');return;}
      console.log('SMOKE synthetic_domain_candidate');
    }
  };
`;

function mime({
  auth = AUTH_PASS,
  laterAuth,
  subject = CHALLENGE,
  from = FROM,
  extraFrom,
  body = 'Synthetic local body, never stored.',
} = {}) {
  const fields = [
    ...(auth === null ? [] : ['Authentication-Results: ' + auth]),
    ...(laterAuth ? ['Authentication-Results: ' + laterAuth] : []),
    'From: ' + from,
    ...(extraFrom ? ['From: ' + extraFrom] : []),
    'To: unrelated@example.test',
    'Subject: ' + subject,
    'Message-ID: <synthetic@example.test>',
    'Content-Type: text/plain',
    '',
    body,
  ];
  return fields.join('\r\n');
}

test('one-shot actual local email handler, SQL marker, restart and expiry', async () => {
  const persistence = mkdtempSync(join(tmpdir(), 'eventnexus-one-shot-proof-'));
  const now = Date.now();
  const openUntil = now + 30 * 60 * 1000;
  const retentionUntil = now + 24 * 60 * 60 * 1000;
  const start = ({
    object = 'one-shot',
    clock = now,
    provenance = true,
  } = {}) =>
    new Miniflare(
      convertV4MiniflareOptions({
        modules: true,
        script: worker,
        name: 'eventnexus-local-one-shot-proof',
        compatibilityDate: '2026-08-11',
        host: '127.0.0.1',
        port: 0,
        unsafeTriggerHandlers: true,
        resourcePersistencePath: persistence,
        durableObjects: {
          SINK: { className: 'MetadataSink', useSQLite: true },
        },
        bindings: {
          LOCAL_PROVENANCE_FIXTURE: provenance,
          EXPECTED_FROM: FROM,
          EXPECTED_TO: TO,
          CHALLENGE,
          FIXTURE_PASS: AUTH_PASS,
          FIXTURE_FAIL: AUTH_FAIL,
          FIXTURE_NOW: clock,
          OPEN_UNTIL: openUntil,
          RETENTION_UNTIL: retentionUntil,
          OBJECT_NAME: object,
        },
      })
    );
  const send = async (mf, raw = mime(), from = FROM, to = TO) => {
    const url = new URL('/cdn-cgi/local/email', await mf.ready);
    url.searchParams.set('from', from);
    url.searchParams.set('to', to);
    const response = await fetch(url, { method: 'POST', body: raw });
    // The local simulator returns HTTP 200 on permanent handler rejection.
    // The independent storage assertions below prove state, not SMTP status.
    assert.equal(response.status, 200);
    await response.text();
  };
  const privateStub = async (mf, name = 'one-shot') => {
    const ns = await mf.getDurableObjectNamespace('SINK');
    return ns.get(ns.idFromName(name));
  };
  const inspect = async (mf, name) => {
    const stub = await privateStub(mf, name);
    const response = await stub.fetch('https://proof.test/inspect');
    assert.equal(response.status, 200);
    return response.json();
  };
  const alarm = async (mf, name) => {
    const stub = await privateStub(mf, name);
    const response = await stub.fetch('https://proof.test/alarm-fixture', {
      method: 'POST',
    });
    assert.equal(response.status, 204);
  };
  const empty = { rows: [], alarm: null };
  const marker = (outcome) => ({
    rows: [
      {
        singleton: 1,
        outcome,
        mailbox_verified: 0,
        recorded_at: now,
        expires_at: retentionUntil,
      },
    ],
    alarm: retentionUntil,
  });
  let mf;
  try {
    mf = start({ provenance: false });
    await send(mf);
    assert.deepEqual(await inspect(mf), empty);
    await mf.dispose();
    mf = start();
    const publicRead = await fetch(new URL('/inspect', await mf.ready));
    assert.equal(publicRead.status, 404);
    const publicWrite = await fetch(new URL('/record', await mf.ready), {
      method: 'POST',
      body: 'synthetic_domain_candidate',
    });
    assert.equal(publicWrite.status, 404);
    const publicAlarm = await fetch(new URL('/alarm-fixture', await mf.ready), {
      method: 'POST',
    });
    assert.equal(publicAlarm.status, 404);
    await send(mf, mime(), 'other@example.test');
    await send(mf, mime(), FROM, TO + '.attacker.test');
    await send(mf, mime({ from: 'other@example.test' }));
    await send(mf, mime({ extraFrom: FROM }));
    await send(mf, mime({ subject: 'wrong challenge' }));
    await send(mf, mime({ auth: AUTH_FAIL, laterAuth: AUTH_PASS }));
    await send(mf, mime({ body: 'x'.repeat(MAX_BYTES) }));
    assert.deepEqual(await inspect(mf), empty);
    await Promise.all([send(mf), send(mf), send(mf)]);
    assert.deepEqual(await inspect(mf), marker('synthetic_domain_candidate'));
    // Eligible but different bytes cannot update or create another marker.
    await send(mf, mime({ body: 'another synthetic message' }));
    assert.deepEqual(await inspect(mf), marker('synthetic_domain_candidate'));
    assert.deepEqual(await inspect(mf, 'unrelated-object'), empty);
    await alarm(mf);
    assert.deepEqual(await inspect(mf), marker('synthetic_domain_candidate'));
    await mf.dispose();
    mf = start({ object: 'unavailable' });
    // Even exact challenged input cannot be declared domain-authenticated
    // when the first authentication result is absent or not supported.
    await send(mf, mime({ auth: null }));
    assert.deepEqual(
      await inspect(mf, 'unavailable'),
      marker('authentication_unavailable')
    );
    await send(mf);
    assert.deepEqual(
      await inspect(mf, 'unavailable'),
      marker('authentication_unavailable')
    );
    assert.deepEqual(await inspect(mf), marker('synthetic_domain_candidate'));
    await mf.dispose();
    mf = start({ clock: openUntil });
    // Restart at a synthetic time equal to the fixed admission deadline.
    await send(mf);
    assert.deepEqual(await inspect(mf), marker('synthetic_domain_candidate'));
    await mf.dispose();
    mf = start({ clock: retentionUntil + 1 });
    await alarm(mf);
    await alarm(mf, 'unavailable');
    assert.deepEqual(await inspect(mf), empty);
    assert.deepEqual(await inspect(mf, 'unavailable'), empty);
    // Expiry fence prevents resurrection even after all row/alarm data clears.
    await send(mf);
    assert.deepEqual(await inspect(mf), empty);
  } finally {
    try {
      if (mf) await mf.dispose();
    } finally {
      const verified = realpathSync(persistence);
      assert.equal(dirname(verified), realpathSync(tmpdir()));
      rmSync(verified, { recursive: true, force: true });
    }
  }
});
