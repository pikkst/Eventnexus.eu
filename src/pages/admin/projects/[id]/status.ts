import type { APIRoute } from 'astro';
import type { AdminSession } from '../../../../lib/auth/session';
import { changeProjectStatus } from '../../../../lib/admin/project-status-store';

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
  const decoder = new TextDecoder();
  let length = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 16000) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    const form = new URLSearchParams(text + decoder.decode());
    const names = [
      'from',
      'to',
      'revision',
      'confirmed',
      'archiveOverride',
      'reason',
    ];
    if (
      [...form.keys()].some((key) => !names.includes(key)) ||
      names.some((key) => form.getAll(key).length > 1)
    )
      return null;
    return form;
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
  const result = await changeProjectStatus(admin, id, fields);
  if (result === 'forbidden')
    return new Response('Forbidden', { status: 403, headers });
  if (result === 'not_found')
    return new Response('Project not found.', { status: 404, headers });
  if (result === 'invalid_transition')
    return new Response('This status change is not allowed.', {
      status: 400,
      headers,
    });
  return new Response(null, {
    status: 303,
    headers: {
      ...headers,
      Location: '/admin/projects/' + id + '?statusChange=' + result,
    },
  });
};
