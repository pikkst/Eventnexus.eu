import type { APIRoute } from 'astro';
import { createClient } from '@supabase/supabase-js';
import { cookieOptions } from '../../../../lib/auth/cookies';
import { getAdminAuthConfig } from '../../../../lib/auth/session';

export const prerender = false;

type LoginError =
  | 'invalid_request'
  | 'invalid_credentials'
  | 'forbidden'
  | 'service_unavailable';

function loginRedirect(error?: LoginError) {
  return new Response(null, {
    status: 303,
    headers: {
      Location: error ? `/admin/login?error=${error}` : '/admin',
      'Cache-Control': 'no-store',
    },
  });
}

async function readCredentials(request: Request) {
  const contentType = request.headers
    .get('content-type')
    ?.split(';')[0]
    ?.trim()
    .toLowerCase();

  let email: unknown;
  let password: unknown;
  try {
    if (contentType === 'application/json') {
      const body = await request.json();
      email = body?.email;
      password = body?.password;
    } else if (contentType === 'application/x-www-form-urlencoded') {
      const form = await request.formData();
      email = form.get('email');
      password = form.get('password');
    }
  } catch {
    return null;
  }

  if (
    typeof email !== 'string' ||
    !email.trim() ||
    typeof password !== 'string' ||
    !password
  ) {
    return null;
  }

  return { email: email.trim(), password };
}

export const POST: APIRoute = async ({ request, cookies }) => {
  const credentials = await readCredentials(request);
  if (!credentials) return loginRedirect('invalid_request');

  const config = getAdminAuthConfig();
  if (!config) return loginRedirect('service_unavailable');

  const clientOptions = {
    auth: { autoRefreshToken: false, persistSession: false },
  };

  try {
    const authClient = createClient(config.url, config.anonKey, clientOptions);
    const { data, error } =
      await authClient.auth.signInWithPassword(credentials);

    if (error?.status && error.status >= 500) {
      return loginRedirect('service_unavailable');
    }
    if (error || !data.user || !data.session) {
      return loginRedirect('invalid_credentials');
    }

    const adminClient = createClient(
      config.url,
      config.serviceRoleKey,
      clientOptions
    );
    const { data: profile, error: profileError } = await adminClient
      .from('profiles')
      .select('role')
      .eq('id', data.user.id)
      .maybeSingle();

    if (profileError) return loginRedirect('service_unavailable');
    if (profile?.role !== 'admin') return loginRedirect('forbidden');

    cookies.set('sb-access-token', data.session.access_token, {
      ...cookieOptions,
      maxAge: data.session.expires_in,
    });

    cookies.set('sb-refresh-token', data.session.refresh_token, {
      ...cookieOptions,
      maxAge: 60 * 60 * 24 * 30,
    });

    return loginRedirect();
  } catch {
    return loginRedirect('service_unavailable');
  }
};
