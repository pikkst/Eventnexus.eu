import { defineMiddleware } from 'astro:middleware';
import { getAdminSession } from './lib/auth/session';
import { cookieOptions } from './lib/auth/cookies';

export const onRequest = defineMiddleware(async (context, next) => {
  const path = context.url.pathname.replace(/\/+$/, '');

  if (path !== '/admin' && !path.startsWith('/admin/')) {
    return next();
  }

  const isLoginPage = path === '/admin/login';
  const result = await getAdminSession(context.request);

  if (result.refreshedTokens) {
    const maxAge = Math.max(0, result.refreshedTokens.expiresIn);
    context.cookies.set('sb-access-token', result.refreshedTokens.accessToken, {
      ...cookieOptions,
      maxAge,
    });
    context.cookies.set(
      'sb-refresh-token',
      result.refreshedTokens.refreshToken,
      {
        ...cookieOptions,
        maxAge: 60 * 60 * 24 * 30,
      }
    );
  }

  const redirect = (location: string) =>
    new Response(null, {
      status: 302,
      headers: { Location: location, 'Cache-Control': 'no-store' },
    });

  const render = async () => {
    const response = await next();
    response.headers.set('Cache-Control', 'no-store');
    return response;
  };

  if (result.status === 'admin') {
    if (isLoginPage) {
      return redirect('/admin');
    }
    (context.locals as Record<string, unknown>).admin = result.session;
    return render();
  }

  if (result.status === 'authenticated') {
    return new Response('Forbidden', {
      status: 403,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  if (isLoginPage) {
    return render();
  }

  return redirect('/admin/login');
});
