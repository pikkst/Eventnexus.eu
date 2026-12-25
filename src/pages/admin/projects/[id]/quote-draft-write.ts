import type { APIRoute } from 'astro';
import type { AdminSession } from '../../../../lib/auth/session';
import {
  executeQuoteDraftWrite,
  parseQuoteDraftWriteForm,
  quoteDraftWriteEnabled,
  type QuoteWriteResult,
} from '../../../../lib/admin/project-quote-write';

export const prerender = false;
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const headers = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};
const status = {
  minted: 200,
  saved: 200,
  forbidden: 403,
  not_found: 404,
  invalid: 400,
  unavailable: 503,
  stale: 409,
  held: 409,
  busy: 409,
  conflict: 409,
} as const;
const response = (result: QuoteWriteResult) =>
  new Response(JSON.stringify(result), {
    status: status[result.kind],
    headers,
  });

async function form(request: Request): Promise<URLSearchParams | null> {
  if (
    request.headers.get('content-type')?.split(';')[0] !==
    'application/x-www-form-urlencoded'
  )
    return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0,
    text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 64000) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    const fields = new URLSearchParams();
    for (const pair of text.split('&')) {
      const separator = pair.indexOf('=');
      if (separator <= 0) return null;
      const decode = (value: string) =>
        decodeURIComponent(value.replaceAll('+', ' '));
      fields.append(
        decode(pair.slice(0, separator)),
        decode(pair.slice(separator + 1))
      );
    }
    return fields;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

/** Registered POST only, default OFF at server and database. No client-side
 * service credentials, no activation/control/authorizer or actual issued quote. */
export const POST: APIRoute = async ({ locals, params, request }) => {
  if (!quoteDraftWriteEnabled(process.env))
    return response({ kind: 'not_found' });
  const { admin } = locals as { admin?: AdminSession };
  if (
    admin?.role !== 'admin' ||
    !uuid.test(admin.user?.id ?? '') ||
    request.headers.get('origin') !== new URL(request.url).origin
  )
    return response({ kind: 'forbidden' });
  const id = params.id?.toLowerCase();
  if (!id || !uuid.test(id)) return response({ kind: 'not_found' });
  const fields = await form(request);
  const input = fields ? parseQuoteDraftWriteForm(fields) : null;
  if (!input) return response({ kind: 'invalid' });
  return response(await executeQuoteDraftWrite(admin, id, input));
};
