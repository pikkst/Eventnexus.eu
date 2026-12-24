// Unregistered local-only adapter. Actual session resolver; the upstream Auth
// and private projection transports are deliberately synthetic test fixtures.
// Do not use in src/pages, add a public RPC, or enable against real data.
import {
  getAdminSession,
  getAdminAuthConfig,
} from '../../src/lib/auth/session.ts';
import {
  renderQuotePreviewResult,
  formatQuoteMinor,
  formatQuoteDate,
} from './pay001-quote-preview.local.mjs';

export const fixtureAnonKey = 'eventnexus-pay001-fixture-anon';
export const fixtureServiceKey = 'eventnexus-pay001-fixture-service';
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const unavailable = () => ({ status: 503, kind: 'unavailable' });
const exactKeys = (value, keys) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));

function decodeProjection(value) {
  if (exactKeys(value, ['kind'])) {
    if (value.kind === 'forbidden') return { status: 403, kind: 'forbidden' };
    if (value.kind === 'not_found') return { status: 404, kind: 'not_found' };
    return unavailable();
  }
  if (
    !exactKeys(value, ['kind', 'history', 'hasMore', 'latestScope']) ||
    value.kind !== 'ok' ||
    typeof value.hasMore !== 'boolean' ||
    !Array.isArray(value.history) ||
    value.history.length > 10 ||
    (value.hasMore && value.history.length !== 10)
  )
    return unavailable();
  if (
    value.history.length === 0
      ? value.latestScope !== null
      : typeof value.latestScope !== 'string' ||
        !value.latestScope.trim() ||
        [...value.latestScope].length > 4000
  )
    return unavailable();

  let previous = 10001;
  const history = [];
  for (const row of value.history) {
    if (
      !exactKeys(row, ['version', 'totalMinor', 'recordedAt']) ||
      !Number.isSafeInteger(row.version) ||
      row.version < 1 ||
      row.version >= previous ||
      typeof row.totalMinor !== 'string' ||
      !/^[1-9][0-9]{0,11}$/.test(row.totalMinor) ||
      typeof row.recordedAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(row.recordedAt) ||
      !Number.isFinite(Date.parse(row.recordedAt)) ||
      new Date(row.recordedAt).toISOString() !== row.recordedAt
    )
      return unavailable();
    previous = row.version;
    history.push({
      version: row.version,
      total: formatQuoteMinor(row.totalMinor),
      recordedAt: formatQuoteDate(row.recordedAt),
    });
  }
  return {
    status: 200,
    kind: 'ok',
    history,
    hasMore: value.hasMore,
    latestScope: value.latestScope,
  };
}

/** Experimental local acceptance entry point, not an Astro API or public RPC. */
export async function localQuoteReadResponse(
  request,
  projectId,
  readPrivateProjection
) {
  try {
    const url = new URL(request.url);
    const config = getAdminAuthConfig();
    const loopback = /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/;
    // Do not invoke the real session resolver unless test-only keys and an
    // explicit local origin are used. No production config/credentials accepted.
    if (
      !loopback.test(url.origin) ||
      !config ||
      config.url !== url.origin ||
      config.anonKey !== fixtureAnonKey ||
      config.serviceRoleKey !== fixtureServiceKey ||
      request.method !== 'GET' ||
      url.search ||
      url.pathname !== '/local-quote/' + projectId ||
      typeof readPrivateProjection !== 'function'
    )
      return renderQuotePreviewResult(unavailable());
    const auth = await getAdminSession(request);
    if (
      auth.status !== 'admin' ||
      auth.session?.role !== 'admin' ||
      !uuid.test(auth.session.user?.id ?? '')
    ) {
      return renderQuotePreviewResult({ status: 403, kind: 'forbidden' });
    }
    // A real registered route must use established middleware cookie refresh;
    // fixture-only helper neither writes nor returns refreshed credentials.
    if (auth.refreshedTokens) return renderQuotePreviewResult(unavailable());
    if (typeof projectId !== 'string' || !uuid.test(projectId)) {
      return renderQuotePreviewResult({ status: 404, kind: 'not_found' });
    }
    // Actor originates exclusively from validated server session. Database
    // projection independently rechecks it in the same snapshot as binding.
    const result = await readPrivateProjection(
      auth.session.user.id,
      projectId.toLowerCase()
    );
    return renderQuotePreviewResult(decodeProjection(result));
  } catch {
    return renderQuotePreviewResult(unavailable());
  }
}
