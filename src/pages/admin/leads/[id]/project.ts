import type { APIRoute } from 'astro';
import { createOrOpenProject } from '../../../../lib/admin/project-from-inquiry';
import type { AdminSession } from '../../../../lib/auth/session';

export const prerender = false;
const headers = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
  'Referrer-Policy': 'no-referrer',
};

export const POST: APIRoute = async ({ locals, params, request }) => {
  const { admin } = locals as { admin?: AdminSession };
  if (admin?.role !== 'admin' || !admin.user?.id)
    return new Response('Forbidden', { status: 403, headers });
  if (request.headers.get('origin') !== new URL(request.url).origin)
    return new Response('Forbidden', { status: 403, headers });

  const result = await createOrOpenProject(admin, params.id);
  if (result.kind === 'ok')
    return new Response(null, {
      status: 303,
      headers: { ...headers, Location: '/admin/projects/' + result.projectId },
    });
  if (result.kind === 'not_found')
    return new Response('Inquiry not found.', { status: 404, headers });
  if (result.kind === 'forbidden')
    return new Response('Forbidden', { status: 403, headers });
  return new Response(
    'The project could not be opened. Go back to the inquiry and try again.',
    { status: 503, headers }
  );
};
