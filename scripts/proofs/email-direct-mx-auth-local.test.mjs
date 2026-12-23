/**
 * Offline-only synthetic direct-MX authentication decision proof.
 * No Worker, HTTP endpoint, provider, address, storage or real email is wired.
 * The private symbol below is only a fixture input, never real MX evidence.
 * This intentionally supports a strict subset of RFC 8601 and RFC 5322:
 * unsupported syntax fails closed; it is not a general MIME/auth parser.
 */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';

const FROM = 'sender@example.test';
const TO = 'replies@eventnexus.example';
const DIRECT_MX_FIXTURE = Symbol('synthetic direct receiving MX fixture');
const MAX_BYTES = 64 * 1024;
const MAX_HEADER_BYTES = 16 * 1024;
const MAX_LINE_BYTES = 998;
const MAX_HEADER_FIELDS = 100;
const MAX_UNFOLDED_BYTES = 4096;
const AUTH = 'Authentication-Results';
const PASS = 'mx.cloudflare.net; dmarc=pass header.from=example.test';
const FAIL = 'mx.cloudflare.net; dmarc=fail header.from=example.test';

const deny = (reason) => ({ decision: 'deny', reason, mailboxVerified: false });

function isDomain(value) {
  return (
    value.length <= 253 &&
    value.includes('.') &&
    value
      .split('.')
      .every(
        (label) =>
          label.length > 0 &&
          label.length <= 63 &&
          /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label)
      )
  );
}

// Only an unambiguous ASCII dot-atom subset, not display names, quoted
// addresses, comments, multiple mailboxes, internationalized addresses, etc.
function parseMailbox(value) {
  const match = /^([a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*)@([a-z0-9.-]+)$/i.exec(
    value
  );
  if (!match || match[1].length > 64 || !isDomain(match[2])) return null;
  return { local: match[1], domain: match[2].toLowerCase() };
}

function parseOrderedHeaders(raw) {
  const end = raw.indexOf('\r\n\r\n', 0, 'ascii');
  if (end < 1 || end + 4 > MAX_HEADER_BYTES) return null;
  const bytes = raw.subarray(0, end);
  // ASCII only in this conservative proof; do not strip high bits with an
  // ASCII decoder before validating. CRLF and TAB are the only controls.
  if (bytes.some((b) => b > 126 || (b < 32 && ![9, 10, 13].includes(b)))) {
    return null;
  }
  const header = bytes.toString('latin1');
  const fields = [];
  for (const line of header.split('\r\n')) {
    if (
      line.length < 1 ||
      line.length > MAX_LINE_BYTES ||
      /[\r\n]/.test(line)
    ) {
      return null;
    }
    if (/^[ \t]/.test(line)) {
      const previous = fields.at(-1);
      if (!previous) return null;
      previous.value += ' ' + line.trim();
      if (previous.value.length > MAX_UNFOLDED_BYTES) return null;
      continue;
    }
    const match = /^([a-z0-9-]+):[ \t]*(.*)$/i.exec(line);
    if (!match || fields.length >= MAX_HEADER_FIELDS) return null;
    fields.push({
      name: match[1].toLowerCase(),
      value: match[2].trim(),
    });
  }
  return fields;
}

// Explicitly restricted grammar: exact authserv-id; semicolon-delimited
// spf/dkim/dmarc results (ASCII unquoted tokens), method-specific property
// names, no comments, version tags, quoted/policy properties, or extensions.
// Unknown or ambiguous syntax is unavailable, rather than a guessed pass.
const supportedProperties = {
  spf: new Set(['smtp.mailfrom', 'smtp.helo']),
  dkim: new Set(['header.d', 'header.i', 'header.s', 'header.b']),
  dmarc: new Set(['header.from']),
};
const supportedResults = new Set([
  'pass',
  'fail',
  'softfail',
  'neutral',
  'none',
  'temperror',
  'permerror',
  'policy',
]);

function parseFirstAuthResult(value) {
  const parts = value.split(';').map((part) => part.trim());
  if (parts.shift() !== 'mx.cloudflare.net' || parts.length < 1) return null;
  const dmarc = [];
  for (const part of parts) {
    const tokens = part.split(/[ \t]+/);
    const methodResult = /^(spf|dkim|dmarc)=([a-z]+)$/.exec(tokens.shift());
    if (!methodResult || !supportedResults.has(methodResult[2])) return null;
    const [, method, result] = methodResult;
    const properties = new Map();
    for (const token of tokens) {
      const property = /^([a-z]+\.[a-z]+)=([A-Za-z0-9._+@-]+)$/.exec(token);
      if (
        !property ||
        !supportedProperties[method].has(property[1]) ||
        properties.has(property[1])
      ) {
        return null;
      }
      properties.set(property[1], property[2]);
    }
    if (method === 'dmarc') {
      const domain = properties.get('header.from');
      if (!domain || !isDomain(domain)) return null;
      dmarc.push({ result, domain: domain.toLowerCase() });
    }
  }
  return dmarc.length === 1 ? dmarc[0] : null;
}

function checkFixture({
  entrypoint,
  provenance,
  envelopeFrom,
  envelopeTo,
  raw,
  rawSize,
}) {
  if (entrypoint !== 'email-fixture' || provenance !== DIRECT_MX_FIXTURE) {
    return deny('provenance_unavailable');
  }
  if (envelopeTo !== TO || envelopeFrom !== FROM) {
    return deny('envelope_mismatch');
  }
  if (
    !Buffer.isBuffer(raw) ||
    !Number.isSafeInteger(rawSize) ||
    rawSize < 1 ||
    rawSize > MAX_BYTES ||
    raw.length !== rawSize
  ) {
    return deny('size_invalid');
  }
  const fields = parseOrderedHeaders(raw);
  if (!fields) return deny('malformed_headers');
  const authors = fields.filter((field) => field.name === 'from');
  const author = authors.length === 1 && parseMailbox(authors[0].value);
  if (!author) return deny('ambiguous_author');
  const expected = parseMailbox(FROM);
  if (author.local !== expected.local || author.domain !== expected.domain) {
    return deny('author_mismatch');
  }
  // FIND selects the first ordered result. Never concatenate/scan later
  // fields for a valid result, even if they look like the provider's field.
  const first = fields.find((field) => field.name === 'authentication-results');
  const auth = first && parseFirstAuthResult(first.value);
  if (!auth) return deny('authentication_unavailable');
  if (auth.result !== 'pass' || auth.domain !== author.domain) {
    return deny('domain_not_authenticated');
  }
  return {
    decision: 'synthetic-domain-candidate',
    authenticatedDomain: auth.domain,
    mailboxVerified: false,
  };
}

function mime(
  fields = [
    [AUTH, PASS],
    ['From', FROM],
    ['To', TO],
  ]
) {
  return Buffer.from(
    fields.map(([name, value]) => name + ': ' + value).join('\r\n') +
      '\r\n\r\nSynthetic body\r\n',
    'utf8'
  );
}

function fixture(raw = mime(), overrides = {}) {
  return {
    entrypoint: 'email-fixture',
    provenance: DIRECT_MX_FIXTURE,
    envelopeFrom: FROM,
    envelopeTo: TO,
    raw,
    rawSize: raw.length,
    ...overrides,
  };
}

function candidate(input) {
  assert.deepEqual(checkFixture(input), {
    decision: 'synthetic-domain-candidate',
    authenticatedDomain: 'example.test',
    mailboxVerified: false,
  });
}

function denied(input, reason) {
  assert.deepEqual(checkFixture(input), deny(reason));
}

function authMime(value, extra = []) {
  return mime([[AUTH, value], ['From', FROM], ['To', TO], ...extra]);
}

test('trusted synthetic direct MX, exact author and bound envelope: domain only', () => {
  candidate(fixture());
});

test('missing provenance denies even a plausible first provider header', () => {
  denied(fixture(mime(), { provenance: undefined }), 'provenance_unavailable');
});

test('string provenance cannot impersonate the private fixture input', () => {
  denied(
    fixture(mime(), { provenance: 'mx.cloudflare.net' }),
    'provenance_unavailable'
  );
});

test('HTTP fixture is denied even with the trusted synthetic symbol', () => {
  denied(
    fixture(mime(), { entrypoint: 'http-fixture' }),
    'provenance_unavailable'
  );
});

test('MIME provenance claim does not authorize an unproven route', () => {
  denied(
    fixture(authMime(PASS, [['X-Provenance', 'mx.cloudflare.net']]), {
      provenance: undefined,
    }),
    'provenance_unavailable'
  );
});

test('wrong envelope recipient despite matching MIME To', () => {
  denied(
    fixture(mime(), { envelopeTo: 'other@eventnexus.example' }),
    'envelope_mismatch'
  );
});

test('lookalike envelope recipient domain', () => {
  denied(
    fixture(mime(), { envelopeTo: TO + '.attacker.test' }),
    'envelope_mismatch'
  );
});

test('different envelope sender cannot use matching MIME From', () => {
  denied(
    fixture(mime(), { envelopeFrom: 'other@example.test' }),
    'envelope_mismatch'
  );
});

test('empty bounce envelope does not qualify as expected sender', () => {
  denied(fixture(mime(), { envelopeFrom: '' }), 'envelope_mismatch');
});

test('MIME To mismatch cannot override exact SMTP recipient', () => {
  candidate(
    fixture(
      mime([
        [AUTH, PASS],
        ['From', FROM],
        ['To', 'different@example.test'],
      ])
    )
  );
});

test('missing Authentication-Results', () => {
  denied(
    fixture(
      mime([
        ['From', FROM],
        ['To', TO],
      ])
    ),
    'authentication_unavailable'
  );
});

test('wrong first authserv-id plus forged later provider success', () => {
  denied(
    fixture(
      authMime('other.example; dmarc=pass header.from=example.test', [
        [AUTH, PASS],
      ])
    ),
    'authentication_unavailable'
  );
});

test('lookalike authserv-id', () => {
  denied(
    fixture(
      authMime(
        PASS.replace('mx.cloudflare.net', 'mx.cloudflare.net.attacker.test')
      )
    ),
    'authentication_unavailable'
  );
});

test('malformed first auth result plus later valid first-party claim', () => {
  denied(
    fixture(authMime('mx.cloudflare.net; dmarc pass', [[AUTH, PASS]])),
    'authentication_unavailable'
  );
});

test('first provider failure followed by forged success', () => {
  denied(fixture(authMime(FAIL, [[AUTH, PASS]])), 'domain_not_authenticated');
});

test('first valid result followed by later failure: ignore later result', () => {
  candidate(fixture(authMime(PASS, [[AUTH, FAIL]])));
});

test('later malformed authentication value cannot change a valid first result', () => {
  candidate(fixture(authMime(PASS, [[AUTH, 'not RFC 8601 syntax']])));
});

test('case-insensitive header field name still selects first failure', () => {
  denied(
    fixture(
      mime([
        ['aUtHeNtIcAtIoN-rEsUlTs', FAIL],
        [AUTH, PASS],
        ['From', FROM],
      ])
    ),
    'domain_not_authenticated'
  );
});

test('valid folded auth field is equivalent to unfolded', () => {
  candidate(
    fixture(
      authMime(
        'mx.cloudflare.net;\r\n\tdmarc=pass\r\n header.from=example.test'
      )
    )
  );
});

test('case-insensitive author domain and DMARC domain', () => {
  candidate(
    fixture(
      mime([
        [AUTH, 'mx.cloudflare.net; dmarc=pass header.from=EXAMPLE.TEST'],
        ['From', 'sender@Example.Test'],
      ])
    )
  );
});

test('different local-part under same validated domain is not expected author', () => {
  denied(
    fixture(
      mime([
        [AUTH, PASS],
        ['From', 'other@example.test'],
      ])
    ),
    'author_mismatch'
  );
});

test('case-altered local-part is not silently normalized', () => {
  denied(
    fixture(
      mime([
        [AUTH, PASS],
        ['From', 'Sender@example.test'],
      ])
    ),
    'author_mismatch'
  );
});

test('two From fields are ambiguous even if identical', () => {
  denied(fixture(authMime(PASS, [['From', FROM]])), 'ambiguous_author');
});

test('multiple addresses in From', () => {
  denied(
    fixture(
      mime([
        [AUTH, PASS],
        ['From', FROM + ', other@example.test'],
      ])
    ),
    'ambiguous_author'
  );
});

test('missing From', () => {
  denied(
    fixture(
      mime([
        [AUTH, PASS],
        ['To', TO],
      ])
    ),
    'ambiguous_author'
  );
});

test('unsupported display-name address fails closed', () => {
  denied(
    fixture(
      mime([
        [AUTH, PASS],
        ['From', 'Sender <' + FROM + '>'],
      ])
    ),
    'ambiguous_author'
  );
});

test('unsupported quoted local-part fails closed', () => {
  denied(
    fixture(
      mime([
        [AUTH, PASS],
        ['From', '"sender"@example.test'],
      ])
    ),
    'ambiguous_author'
  );
});

test('duplicate DMARC passes are ambiguous', () => {
  denied(
    fixture(authMime(PASS + '; dmarc=pass header.from=example.test')),
    'authentication_unavailable'
  );
});

test('conflicting DMARC results are ambiguous', () => {
  denied(
    fixture(authMime(PASS + '; dmarc=fail header.from=example.test')),
    'authentication_unavailable'
  );
});

test('duplicate header.from properties are ambiguous', () => {
  denied(
    fixture(authMime(PASS + ' header.from=example.test')),
    'authentication_unavailable'
  );
});

test('wrong author domain on a DMARC pass', () => {
  denied(
    fixture(authMime(PASS.replace('example.test', 'attacker.test'))),
    'domain_not_authenticated'
  );
});

test('missing DMARC author-domain property', () => {
  denied(
    fixture(authMime('mx.cloudflare.net; dmarc=pass')),
    'authentication_unavailable'
  );
});

test('SPF HELO pass and unaligned DKIM pass alone are insufficient', () => {
  denied(
    fixture(
      authMime(
        'mx.cloudflare.net; spf=pass smtp.helo=example.test; dkim=pass header.d=attacker.test'
      )
    ),
    'authentication_unavailable'
  );
});

test('SPF and DKIM pass do not override explicit DMARC failure', () => {
  denied(
    fixture(
      authMime(
        FAIL +
          '; spf=pass smtp.mailfrom=sender@example.test; dkim=pass header.d=example.test'
      )
    ),
    'domain_not_authenticated'
  );
});

test('multiple individual DKIM results may coexist with a single DMARC pass', () => {
  candidate(
    fixture(
      authMime(
        'mx.cloudflare.net; dkim=fail header.d=other.test; dkim=pass header.d=example.test; dmarc=pass header.from=example.test'
      )
    )
  );
});

test('unsupported RFC 8601 comment fails closed', () => {
  denied(fixture(authMime(PASS + ' (comment)')), 'authentication_unavailable');
});

test('unsupported quoted property fails closed', () => {
  denied(
    fixture(
      authMime('mx.cloudflare.net; dmarc=pass header.from="example.test"')
    ),
    'authentication_unavailable'
  );
});

test('unsupported method policy extension fails closed', () => {
  denied(fixture(authMime(PASS + '; arc=pass')), 'authentication_unavailable');
});

test('malformed result suffix does not substring-match a pass', () => {
  denied(
    fixture(authMime(PASS.replace('dmarc=pass', 'dmarc=passer'))),
    'authentication_unavailable'
  );
});

test('bare LF inside a header field fails closed', () => {
  denied(
    fixture(authMime(PASS + '\n' + AUTH + ': ' + PASS)),
    'malformed_headers'
  );
});

test('bare CR inside a header field fails closed', () => {
  denied(
    fixture(authMime(PASS + '\r' + AUTH + ': ' + PASS)),
    'malformed_headers'
  );
});

test('initial orphan folded line fails closed', () => {
  denied(
    fixture(Buffer.concat([Buffer.from(' orphan\r\n'), mime()])),
    'malformed_headers'
  );
});

test('malformed header field name fails closed', () => {
  denied(
    fixture(authMime(PASS, [['Invalid Name', 'value']])),
    'malformed_headers'
  );
});

test('non-ASCII header bytes do not become ASCII by decoding', () => {
  denied(fixture(authMime(PASS, [['Subject', '\u00e9']])), 'malformed_headers');
});

test('NUL header byte fails closed', () => {
  denied(
    fixture(authMime(PASS, [['Subject', 'nul\u0000byte']])),
    'malformed_headers'
  );
});

test('oversized raw message fails before header parsing', () => {
  denied(fixture(Buffer.alloc(MAX_BYTES + 1)), 'size_invalid');
});

test('truncated stream size mismatch', () => {
  denied(fixture(mime(), { rawSize: mime().length + 1 }), 'size_invalid');
});

test('invalid declared size', () => {
  denied(fixture(mime(), { rawSize: '100' }), 'size_invalid');
});

test('missing CRLF header separator', () => {
  denied(
    fixture(Buffer.from(AUTH + ': ' + PASS + '\r\nFrom: ' + FROM)),
    'malformed_headers'
  );
});

test('oversized single header line', () => {
  denied(
    fixture(authMime(PASS, [['Subject', 'x'.repeat(MAX_LINE_BYTES)]])),
    'malformed_headers'
  );
});

test('unfolded header overflow', () => {
  const value = 'x' + ('\r\n ' + 'x'.repeat(800)).repeat(6);
  denied(fixture(authMime(PASS, [['Subject', value]])), 'malformed_headers');
});

test('header field count overflow', () => {
  const extras = Array.from({ length: MAX_HEADER_FIELDS }, () => [
    'X-Test',
    'x',
  ]);
  denied(fixture(authMime(PASS, extras)), 'malformed_headers');
});

test('aggregate header byte overflow', () => {
  const extras = Array.from({ length: 30 }, () => ['X-Test', 'x'.repeat(800)]);
  denied(fixture(authMime(PASS, extras)), 'malformed_headers');
});

test('body text cannot add another authentication result or override header failure', () => {
  const raw = Buffer.concat([authMime(FAIL), Buffer.from(AUTH + ': ' + PASS)]);
  denied(fixture(raw), 'domain_not_authenticated');
});

test('valid domain candidate never proves identity or grants any authorization', () => {
  const result = checkFixture(fixture());
  assert.equal(result.mailboxVerified, false);
  assert.deepEqual(Object.keys(result).sort(), [
    'authenticatedDomain',
    'decision',
    'mailboxVerified',
  ]);
});
