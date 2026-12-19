import type { APIRoute } from 'astro';
import { getAdminSession } from '../../../lib/auth/session';
import { readProjectBoard } from '../../../lib/admin/project-board';

export const prerender = false;
const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };

export const GET: APIRoute = async ({ request, url }) => {
  const auth = await getAdminSession(request);
  if (auth.status !== 'admin') {
    return Response.json(
      { error: 'Access denied' },
      {
        status: auth.status === 'authenticated' ? 403 : 401,
        headers,
      }
    );
  }
  const result = await readProjectBoard(auth.session, url.searchParams);
  if (result.kind === 'ok')
    return Response.json(
      { projects: result.rows, hasNext: result.hasNext },
      { headers }
    );
  const status =
    result.kind === 'invalid_filters'
      ? 400
      : result.kind === 'forbidden'
        ? 403
        : 503;
  return Response.json(
    { error: status === 400 ? 'Invalid filters' : 'Project board unavailable' },
    { status, headers }
  );
};
