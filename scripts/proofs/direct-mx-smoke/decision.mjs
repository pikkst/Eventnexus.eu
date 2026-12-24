/** Strict ASCII subset derived from the reviewed local #109 parser.
 * No claim of real SMTP provenance; that requires independent operational proof.
 * No message material leaves this module except the bounded decision.
 */
export const MAX_BYTES = 64 * 1024;
const MAX_HEADER_BYTES = 16 * 1024;
const MAX_LINE_BYTES = 998;
const MAX_HEADER_FIELDS = 100;
const MAX_UNFOLDED_BYTES = 4096;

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
  if (
    !match ||
    match[0] !== value ||
    match[1].length > 64 ||
    !isDomain(match[2])
  )
    return null;
  return { local: match[1], domain: match[2].toLowerCase() };
}

function parseOrderedHeaders(raw) {
  let end = -1;
  for (let i = 0; i + 3 < Math.min(raw.length, MAX_HEADER_BYTES); i++) {
    if (
      raw[i] === 13 &&
      raw[i + 1] === 10 &&
      raw[i + 2] === 13 &&
      raw[i + 3] === 10
    ) {
      end = i;
      break;
    }
  }
  if (end < 1 || end + 4 > MAX_HEADER_BYTES) return null;
  const bytes = raw.subarray(0, end);
  // ASCII only in this conservative proof; do not strip high bits with an
  // ASCII decoder before validating. CRLF and TAB are the only controls.
  if (bytes.some((b) => b > 126 || (b < 32 && ![9, 10, 13].includes(b)))) {
    return null;
  }
  const header = new TextDecoder().decode(bytes);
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

export function configuration(env) {
  const expected =
    typeof env.SMOKE_FROM === 'string' && parseMailbox(env.SMOKE_FROM);
  const recipient =
    typeof env.SMOKE_TO === 'string' &&
    /^proof-([a-f0-9]{32})@rootwise\.site$/.exec(env.SMOKE_TO);
  const start =
    typeof env.SMOKE_NOT_BEFORE === 'string' &&
    /^\d{13}$/.test(env.SMOKE_NOT_BEFORE)
      ? Number(env.SMOKE_NOT_BEFORE)
      : NaN;
  if (
    env.SMOKE_ARMED !== 'true' ||
    !expected ||
    !recipient ||
    recipient[0] !== env.SMOKE_TO ||
    env.SMOKE_NOT_BEFORE?.length !== 13 ||
    !Number.isSafeInteger(start) ||
    env.SMOKE_SUBJECT !== `ADM-006 proof ${recipient[1]}`
  )
    return null;
  return {
    from: env.SMOKE_FROM,
    to: env.SMOKE_TO,
    subject: env.SMOKE_SUBJECT,
    domain: expected.domain,
    start,
    end: start + 30 * 60 * 1000,
    expiry: start + 24 * 60 * 60 * 1000,
  };
}

export function windowOpen(config, now) {
  return (
    config !== null &&
    Number.isSafeInteger(now) &&
    now >= config.start &&
    now < config.end
  );
}

export async function readBounded(raw, declaredSize) {
  if (
    !Number.isSafeInteger(declaredSize) ||
    declaredSize < 1 ||
    declaredSize > MAX_BYTES
  )
    return null;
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

// One unambiguous ASCII mailbox, optionally preceded by a restricted display
// phrase (including a common RFC 2047 encoded-word shape). Display text is never
// decoded, trusted, logged or retained. Lists, comments and escapes are denied.
function authorMatches(value, expected) {
  if (value === expected) return true;
  const match = /^(.+) <([^<>]+)>$/.exec(value);
  if (!match || match[0] !== value || match[2] !== expected) return false;
  const phrase = match[1];
  if (/^"[A-Za-z0-9 ._'-]+"$/.test(phrase)) return true;
  return phrase
    .split(/ +/)
    .every(
      (part) =>
        /^[A-Za-z0-9._'-]+$/.test(part) ||
        /^=\?[A-Za-z0-9_-]+\?[bBqQ]\?[A-Za-z0-9+/_=-]+\?=$/.test(part)
    );
}

export function classify(raw, config) {
  if (
    !config ||
    !(raw instanceof Uint8Array) ||
    raw.length < 1 ||
    raw.length > MAX_BYTES
  )
    return 'reject';
  const fields = parseOrderedHeaders(raw);
  if (!fields) return 'reject';
  const authors = fields.filter((f) => f.name === 'from');
  const subjects = fields.filter((f) => f.name === 'subject');
  if (
    authors.length !== 1 ||
    !authorMatches(authors[0].value, config.from) ||
    subjects.length !== 1 ||
    subjects[0].value !== config.subject
  )
    return 'reject';
  const first = fields.find((f) => f.name === 'authentication-results');
  const auth = first && parseFirstAuthResult(first.value);
  if (!auth) return 'authentication_unavailable';
  if (auth.result !== 'pass' || auth.domain !== config.domain) return 'reject';
  return 'provider_domain_candidate';
}
