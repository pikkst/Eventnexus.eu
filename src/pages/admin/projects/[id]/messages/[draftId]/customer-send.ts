import type { APIRoute } from 'astro';
import type { AdminSession } from '../../../../../../lib/auth/session';
import { customerSendEnabled } from '../../../../../../lib/admin/project-customer-drafts';
import {
  attemptConfirmedCustomerSend,
  readCustomerConfirmation,
} from '../../../../../../lib/admin/project-customer-send';
import { createProjectDeliveryStore } from '../../../../../../lib/admin/project-delivery-rpc';
import { createBoundedResendDraftProvider } from '../../../../../../lib/resend/project-drafts';
import { getSupabaseServerClient } from '../../../../../../lib/supabase/server';

export const prerender = false;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function reply(kind: string, status: number) {
  return new Response(JSON.stringify({ kind }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}
export const POST: APIRoute = async ({ locals, params, request }) => {
  const { admin } = locals as { admin?: AdminSession };
  if (
    admin?.role !== 'admin' ||
    !uuid.test(admin.user.id) ||
    request.headers.get('origin') !== new URL(request.url).origin
  )
    return reply('forbidden', 403);
  const projectId = params.id?.toLowerCase();
  const draftId = params.draftId?.toLowerCase();
  if (
    !projectId ||
    !draftId ||
    !uuid.test(projectId) ||
    !uuid.test(draftId) ||
    !customerSendEnabled(process.env)
  )
    return reply('unavailable', 404);
  const confirmation = await readCustomerConfirmation(request);
  if (!confirmation) return reply('confirmation_required', 400);
  const apiKey = process.env.RESEND_API_KEY;
  const sender = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !sender) return reply('unavailable', 503);
  try {
    const db = getSupabaseServerClient();
    if (!('rpc' in db)) return reply('unavailable', 503);
    const store = createProjectDeliveryStore(
      (name, args) => db.rpc(name, args),
      { projectId, adminId: admin.user.id, sender, confirmation }
    );
    const result = await attemptConfirmedCustomerSend(
      draftId,
      confirmation,
      sender,
      { store, provider: createBoundedResendDraftProvider(apiKey) }
    );
    switch (result.kind) {
      case 'accepted':
      case 'already_accepted':
        return reply(result.kind, 200);
      case 'busy':
      case 'needs_reconciliation':
      case 'confirmation_changed':
        return reply(result.kind, 409);
      case 'rejected':
        return reply(result.kind, 422);
      case 'unknown':
        return reply(result.kind, 202);
      default:
        return reply('unavailable', 503);
    }
  } catch {
    return reply('unavailable', 503);
  }
};
