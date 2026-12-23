/**
 * Isolated SMTP envelope feasibility proof, not a production mail handler.
 * Run after npm ci with the exact repository Wrangler/Miniflare lockfile.
 * No DNS, Cloudflare account, Supabase, Resend, forwarding or real email.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const expected = [
  'envelope_accepted',
  'envelope_rejected',
  'envelope_rejected',
  'sink_unavailable',
  'size_rejected',
  'envelope_accepted',
];

if (process.argv[2] !== '--local-child') {
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(import.meta.url), '--local-child'],
    {
      encoding: 'utf8',
      timeout: 30000,
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    }
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const actual = [...result.stdout.matchAll(/^PROOF (\w+)$/gm)].map(
    (match) => match[1]
  );
  assert.deepEqual(actual, expected);
  console.log('6/6 envelope handler decisions verified');
} else {
  const { Miniflare, convertV4MiniflareOptions } = await import('miniflare');
  // Use only the local simulation trigger, never a deployed HTTP route.
  const worker = `
    export default {
      async email(message, env) {
        if (message.to !== env.EXPECTED_RECIPIENT) {
          console.log("PROOF envelope_rejected");
          message.setReject("Recipient is not configured for this proof");
          return;
        }
        if (!Number.isSafeInteger(message.rawSize) || message.rawSize > 65536) {
          console.log("PROOF size_rejected");
          message.setReject("Message exceeds proof limit");
          return;
        }
        // Synthetic failure injection only; never authorize using MIME headers.
        if (message.headers.get("x-proof-fail") === "yes") {
          console.log("PROOF sink_unavailable");
          throw new Error("Synthetic sink unavailable");
        }
        console.log("PROOF envelope_accepted");
      }
    };
  `;
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: worker,
      compatibilityDate: '2026-08-11',
      host: '127.0.0.1',
      port: 0,
      unsafeTriggerHandlers: true,
      bindings: { EXPECTED_RECIPIENT: 'replies@eventnexus.example' },
    })
  );
  try {
    const base = await mf.ready;
    const cases = [
      ['replies@eventnexus.example', 'other@example.test', false],
      ['other@example.test', 'replies@eventnexus.example', false],
      [
        'replies@eventnexus.example.attacker.test',
        'replies@eventnexus.example',
        false,
      ],
      ['replies@eventnexus.example', 'replies@eventnexus.example', true],
      [
        'replies@eventnexus.example',
        'replies@eventnexus.example',
        false,
        'x'.repeat(65537),
      ],
      ['replies@eventnexus.example', 'replies@eventnexus.example', false],
    ];
    for (const [to, header, fail, payload = 'Synthetic content'] of cases) {
      const url = new URL('/cdn-cgi/local/email', base);
      url.searchParams.set('from', 'sender@example.test');
      url.searchParams.set('to', to);
      const body = [
        'From: sender@example.test',
        'To: ' + header,
        'Subject: Synthetic test',
        'Message-ID: <synthetic@example.test>',
        'X-Proof-Fail: ' + (fail ? 'yes' : 'no'),
        'Content-Type: text/plain',
        '',
        payload,
      ].join('\r\n');
      const response = await fetch(url, { method: 'POST', body });
      // Local simulator reports handler invocation, not the actual SMTP reply.
      assert.equal(response.status, fail ? 500 : 200);
      await response.text();
    }
  } finally {
    await mf.dispose();
  }
}
