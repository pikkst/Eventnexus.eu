import type { APIRoute } from 'astro';
import type { AdminSession } from '../../../../lib/auth/session';
import {
  confirmOwnerQuote,
  parseOwnerConfirmation,
  ownerQuoteConfirmationEnabled,
  type OwnerConfirmResult,
} from '../../../../lib/admin/project-quote-owner-confirmation';

export const prerender = false;
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const status = {
  confirmed: 200,
  forbidden: 403,
  unavailable: 503,
  not_found: 404,
  stale: 409,
  invalid: 400,
} as const;
function response(result: OwnerConfirmResult) {
  return new Response(JSON.stringify(result), {
    status: status[result.kind],
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
async function boundedForm(request: Request): Promise<URLSearchParams | null> {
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
      if (bytes > 2048) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    const fields = new URLSearchParams();
    for (const pair of text.split('&')) {
      const split = pair.indexOf('=');
      if (split <= 0) return null;
      const decode = (v: string) => decodeURIComponent(v.replaceAll('+', ' '));
      fields.append(
        decode(pair.slice(0, split)),
        decode(pair.slice(split + 1))
      );
    }
    return fields;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
export const POST: APIRoute = async ({ locals, params, request }) => {
  if (!ownerQuoteConfirmationEnabled(process.env))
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
  const fields = await boundedForm(request);
  const input = fields ? parseOwnerConfirmation(fields) : null;
  if (!input) return response({ kind: 'invalid' });
  return response(await confirmOwnerQuote(admin, id, input));
};
