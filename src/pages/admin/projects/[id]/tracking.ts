import type { APIRoute } from 'astro';
import type { AdminSession } from '../../../../lib/auth/session';
import { updateProjectTracking } from '../../../../lib/admin/project-tracking';

export const prerender = false;
const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
async function readForm(request: Request) {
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
    return new URLSearchParams(text + decoder.decode());
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
export const POST: APIRoute = async ({ locals, params, request }) => {
  const { admin } = locals as { admin?: AdminSession };
  if (
    admin?.role !== 'admin' ||
    !admin.user?.id ||
    request.headers.get('origin') !== new URL(request.url).origin
  )
    return new Response('Forbidden', { status: 403, headers });
  const id = params.id?.toLowerCase();
  if (!id || !uuid.test(id))
    return new Response('Project not found.', { status: 404, headers });
  const fields = await readForm(request);
  if (!fields) return new Response('Invalid form.', { status: 400, headers });
  const result = await updateProjectTracking(admin, id, fields);
  if (result === 'forbidden')
    return new Response('Forbidden', { status: 403, headers });
  if (result === 'not_found')
    return new Response('Project not found.', { status: 404, headers });
  return new Response(null, {
    status: 303,
    headers: {
      ...headers,
      Location: '/admin/projects/' + id + '?trackingChange=' + result,
    },
  });
};
