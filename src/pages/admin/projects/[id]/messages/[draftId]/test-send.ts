import type { APIRoute } from 'astro';
import type { AdminSession } from '../../../../../../lib/auth/session';
import { createProjectDeliveryStore } from '../../../../../../lib/admin/project-delivery-rpc';
import {
  attemptConfiguredProjectMailTest,
  hasEmptyProjectMailTestBody,
  readProjectMailTestGate,
} from '../../../../../../lib/admin/project-mail-test-gate';
import { createBoundedResendDraftProvider } from '../../../../../../lib/resend/project-drafts';
import { getSupabaseServerClient } from '../../../../../../lib/supabase/server';

export const prerender = false;
const headers = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
  'Content-Type': 'application/json; charset=utf-8',
};

function reply(kind: string, status: number) {
  return new Response(JSON.stringify({ kind }), { status, headers });
}

export const POST: APIRoute = async ({ locals, params, request }) => {
  const { admin } = locals as { admin?: AdminSession };
  if (
    admin?.role !== 'admin' ||
    !admin.user.id ||
    request.headers.get('origin') !== new URL(request.url).origin
  )
    return reply('forbidden', 403);
  const gate = readProjectMailTestGate(process.env);
  if (
    !gate ||
    process.env.SUPABASE_MOCK_MODE === 'true' ||
    gate.projectId !== params.id ||
    gate.draftId !== params.draftId
  )
    return reply('unavailable', 404);
  if (
    request.headers.get('x-eventnexus-confirm') !== 'send-test-draft' ||
    !(await hasEmptyProjectMailTestBody(request))
  )
    return reply('confirmation_required', 400);
  const apiKey = process.env.RESEND_API_KEY;
  const sender = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !sender) return reply('unavailable', 503);
  try {
    const db = getSupabaseServerClient();
    if (!('rpc' in db)) return reply('unavailable', 503);
    const store = createProjectDeliveryStore(
      (name, args) => db.rpc(name, args),
      {
        projectId: gate.projectId,
        adminId: admin.user.id,
        sender,
      }
    );
    const result = await attemptConfiguredProjectMailTest(gate, {
      gate,
      store,
      provider: createBoundedResendDraftProvider(apiKey),
    });
    if (result.kind === 'accepted' || result.kind === 'already_accepted')
      return reply(result.kind, 200);
    if (result.kind === 'unknown') return reply('unknown', 202);
    if (result.kind === 'needs_reconciliation' || result.kind === 'busy')
      return reply(result.kind, 409);
    if (result.kind === 'rejected') return reply('rejected', 422);
    return reply('unavailable', 503);
  } catch {
    return reply('unavailable', 503);
  }
};
