// Offline fixture proof only. No imports from src/, no network, server, DB,
// credentials, environment flags, deployment, or actual project records.
const projectId = '00000000-0000-4000-8000-000000000101';
const leadId = '00000000-0000-4000-8000-000000000201';
const actorId = '00000000-0000-4000-8000-000000000301';
const generation = '00000000-0000-4000-8000-000000000401';
const limit = 10;
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const headers = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
};

const escape = (value) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
export const formatQuoteMinor = (minor) => {
  const cents = BigInt(minor);
  return `€${new Intl.NumberFormat('en-IE').format(cents / 100n)}.${String(cents % 100n).padStart(2, '0')}`;
};
export const formatQuoteDate = (timestamp) =>
  new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Europe/Tallinn',
  }).format(new Date(timestamp)) + ' (Tallinn)';

// Synthetic coherent-snapshot fixture, not an actual session or database adapter.
export function syntheticQuoteFixture() {
  return {
    session: { role: 'admin', user: { id: actorId } },
    actor: { id: actorId, role: 'admin' },
    request: { projectId, leadId, generation },
    binding: { projectId, leadId, generation, readState: 'internal_active' },
    rows: [3, 2, 1].map((version) => ({
      projectId,
      leadId,
      generation,
      version,
      currency: 'EUR',
      totalMinor: version * 100025,
      scope:
        version === 3
          ? 'Synthetic project planning and accessibility review.'
          : `Private older fixture scope ${version}`,
      recordedAt: `2026-12-2${version}T10:00:00Z`,
      recordedBy: actorId,
      intentId: `00000000-0000-4000-8000-00000000050${version}`,
    })),
  };
}

const unavailable = () => ({ status: 503, kind: 'unavailable' });
const canonicalTimestamp = (value) => {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)
  )
    return false;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.valueOf())) return false;
  const [whole, fraction = ''] = value.slice(0, -1).split('.');
  return parsed.toISOString() === `${whole}.${fraction.padEnd(3, '0')}Z`;
};

// A production adapter must establish this coherent snapshot and trusted live actor
// before invoking any projection. This proof accepts only synthetic supplied values.
export function projectQuoteFixtureProjection(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return { status: 403, kind: 'forbidden' };
  const { session, actor, request, binding, rows } = input;
  if (
    session?.role !== 'admin' ||
    !uuid.test(session.user?.id ?? '') ||
    actor?.role !== 'admin' ||
    actor.id !== session.user.id
  ) {
    return { status: 403, kind: 'forbidden' };
  }
  if (
    ![request?.projectId, request?.leadId, request?.generation].every(
      (v) => typeof v === 'string' && uuid.test(v)
    )
  ) {
    return { status: 404, kind: 'not_found' };
  }
  if (binding === null) return { status: 404, kind: 'not_found' };
  if (
    !binding ||
    binding.projectId !== request.projectId ||
    binding.leadId !== request.leadId ||
    binding.generation !== request.generation
  ) {
    return unavailable();
  }
  if (binding.readState !== 'internal_active') return unavailable();
  if (!Array.isArray(rows) || rows.length > limit + 1) return unavailable();
  let previous = 10001;
  for (const row of rows) {
    if (
      !row ||
      row.projectId !== request.projectId ||
      row.leadId !== request.leadId ||
      row.generation !== request.generation ||
      row.currency !== 'EUR' ||
      !Number.isSafeInteger(row.version) ||
      row.version < 1 ||
      row.version >= previous ||
      !Number.isSafeInteger(row.totalMinor) ||
      row.totalMinor < 1 ||
      row.totalMinor > 999999999999 ||
      typeof row.scope !== 'string' ||
      row.scope.length > 4000 ||
      !row.scope.trim() ||
      !canonicalTimestamp(row.recordedAt)
    )
      return unavailable();
    previous = row.version;
  }
  const history = rows.slice(0, limit).map((row) => ({
    version: row.version,
    total: formatQuoteMinor(row.totalMinor),
    recordedAt: formatQuoteDate(row.recordedAt),
  }));
  // Allowlisted projection: no raw row/identity/UUID/actor/intent/older scope.
  return {
    status: 200,
    kind: 'ok',
    history,
    hasMore: rows.length > limit,
    latestScope: rows.length ? rows[0].scope : null,
  };
}

const styles = `<style>
*{box-sizing:border-box}body{margin:0;color:#0f172a;background:#f8fafc;font:16px/1.5 system-ui,sans-serif}
main{max-width:56rem;margin:0 auto;padding:24px 20px}.panel{min-width:0;background:white;border:1px solid #cbd5e1;border-radius:8px;padding:20px}
h1,h2,h3,p{overflow-wrap:anywhere}h1{font-size:1.75rem}h2{font-size:1.2rem;margin:0}h3{font-size:1rem;margin:1.25rem 0 .4rem}.notice{font-size:.875rem;color:#334155}.scope{white-space:pre-wrap;overflow-wrap:anywhere}.history{list-style:none;padding:0;display:grid;gap:12px}.history li{border:1px solid #cbd5e1;border-radius:6px;padding:12px;min-width:0;overflow-wrap:anywhere}.history p{margin:0}.amount{font-weight:600}.date{font-size:.875rem;color:#475569}.badge{display:inline-block;background:#e2e8f0;color:#1e293b;padding:3px 8px;border-radius:4px;font-size:.75rem}
@media (min-width:640px){.history{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>`;

// Returns a Response for local tests, never registered as an HTTP route.
export function renderSyntheticQuotePreview(input) {
  return renderQuotePreviewResult(projectQuoteFixtureProjection(input));
}

// Shared bounded, escaped fixture renderer; accepts only a validated projection.
export function renderQuotePreviewResult(result) {
  let content;
  if (result.kind !== 'ok') {
    const message =
      result.kind === 'forbidden'
        ? 'Access denied.'
        : result.kind === 'not_found'
          ? 'Project not found.'
          : 'Internal quote draft preview is unavailable.';
    content = `<p role="status">${message}</p>`;
  } else {
    content = `<h2>Internal quote drafts</h2><p class="notice">Read-only synthetic fixture. Not an issued quote, invoice, payment request or amount due.</p>${result.history.length ? `<h3>Latest internal scope</h3><p class="scope">${escape(result.latestScope)}</p><h3>Version history</h3><ul class="history">${result.history.map((item) => `<li><p><strong>Version ${item.version}</strong></p><p class="amount">${escape(item.total)}</p><p class="date">${escape(item.recordedAt)}</p></li>`).join('')}</ul>${result.hasMore ? '<p class="notice">Showing the 10 most recent versions.</p>' : ''}` : '<p>No internal quote drafts recorded.</p>'}`;
  }
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Offline project detail preview</title>${styles}</head><body><main><span class="badge">Synthetic preview only</span><h1>Project details</h1><section class="panel">${content}</section></main></body></html>`,
    { status: result.status, headers }
  );
}
