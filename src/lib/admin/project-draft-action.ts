import type { APIRoute } from 'astro';
import type { AdminSession } from '../auth/session';
import { getSupabaseServerClient } from '../supabase/server';
import { projectMessageTemplates } from './project-message-templates';

import { customerDraftsEnabled } from './project-customer-drafts';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const fields = ['id', 'type', 'subject', 'body'];
const allowedTypes = new Set<string>([
  'custom',
  ...projectMessageTemplates.map(({ id }) => id),
]);
const statuses = {
  forbidden: 403,
  not_found: 404,
  missing_recipient: 422,
  invalid: 400,
  conflict: 409,
} as const;

function reply(kind: string, status: number, id?: string) {
  return new Response(JSON.stringify(id ? { kind, id } : { kind }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}

async function parseDraft(request: Request) {
  if (
    request.headers.get('content-type')?.split(';')[0] !==
    'application/x-www-form-urlencoded'
  )
    return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 100_000) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    const form = new URLSearchParams(text + decoder.decode());
    if (
      [...form.keys()].some((field) => !fields.includes(field)) ||
      fields.some((field) => form.getAll(field).length !== 1)
    )
      return null;
    const id = form.get('id')!;
    const type = form.get('type')!;
    const subject = form.get('subject')!;
    const body = form.get('body')!;
    if (
      !uuid.test(id) ||
      !allowedTypes.has(type) ||
      !subject.trim() ||
      subject.length > 160 ||
      /[\u0000-\u001f\u007f]/u.test(subject) ||
      !body.trim() ||
      body.length > 8000 ||
      body.includes('\0')
    )
      return null;
    return { id: id.toLowerCase(), type, subject, body };
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export function saveProjectDraft(forCustomer: boolean): APIRoute {
  return async ({ locals, params, request }) => {
    const { admin } = locals as { admin?: AdminSession };
    if (
      admin?.role !== 'admin' ||
      !uuid.test(admin.user.id) ||
      !admin.user.email ||
      request.headers.get('origin') !== new URL(request.url).origin
    )
      return reply('forbidden', 403);
    const projectId = params.id?.toLowerCase();
    if (!projectId || !uuid.test(projectId)) return reply('not_found', 404);
    if (forCustomer && !customerDraftsEnabled(process.env))
      return reply('not_found', 404);
    const draft = await parseDraft(request);
    if (!draft) return reply('invalid', 400);
    if (process.env.SUPABASE_MOCK_MODE === 'true')
      return reply('unavailable', 503);
    try {
      const db = getSupabaseServerClient();
      if (!('rpc' in db)) return reply('unavailable', 503);
      const { data, error } = await db.rpc(
        forCustomer
          ? 'save_customer_project_message_draft'
          : 'save_project_message_draft',
        {
          p_project_id: projectId,
          p_intent_id: draft.id,
          p_actor_id: admin.user.id,
          p_sender: admin.user.email,
          p_kind: draft.type,
          p_subject: draft.subject,
          p_body: draft.body,
        }
      );
      if (!error && data === 'saved') return reply('saved', 200, draft.id);
      if (!error && typeof data === 'string' && Object.hasOwn(statuses, data))
        return reply(data, statuses[data as keyof typeof statuses]);
      return reply('unavailable', 503);
    } catch {
      return reply('unavailable', 503);
    }
  };
}
