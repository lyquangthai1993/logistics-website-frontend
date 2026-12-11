import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { normalizeRole } from '@/lib/role-utils';

const publicRoutes = ['/auth/sign-in', '/auth/forgot-password', '/auth/reset-password', '/auth'];

const roleRouteMap: Record<string, string[]> = {
  '/dashboard/admin/edit-queue': [],
  '/dashboard/admin/cronjobs': ['SUPER_ADMIN'],
  '/dashboard/admin/hub-transit-routes': ['SUPER_ADMIN'],
  '/dashboard/admin/hubs': ['SUPER_ADMIN'],
  '/dashboard/admin/interventions': ['SUPER_ADMIN'],
  '/dashboard/admin/storage-fees': ['SUPER_ADMIN'],
  '/dashboard/admin/reports': ['SUPER_ADMIN', 'REPORT_VIEWER'],
  '/dashboard/admin': ['SUPER_ADMIN'],
  '/dashboard/users': ['SUPER_ADMIN'],
  '/dashboard/orders': ['SUPER_ADMIN', 'DISPATCHER', 'FLEET_MANAGER', 'WAREHOUSE_MANAGER'],
  '/dashboard/trips': ['SUPER_ADMIN', 'FLEET_MANAGER'],
  '/dashboard/fleet': ['SUPER_ADMIN', 'FLEET_MANAGER'],
  '/dashboard/warehouse': ['SUPER_ADMIN', 'WAREHOUSE_MANAGER'],
  '/dashboard': ['SUPER_ADMIN', 'DISPATCHER', 'FLEET_MANAGER', 'WAREHOUSE_MANAGER']
};

function getRoleDefaultPath(userRole?: string): string {
  switch (userRole) {
    case 'WAREHOUSE_MANAGER':
      return '/dashboard/warehouse/orders';
    case 'FLEET_MANAGER':
      return '/dashboard/trips';
    case 'DISPATCHER':
      return '/dashboard/warehouse/orders';
    case 'REPORT_VIEWER':
      return '/dashboard/admin/reports';
    case 'SUPER_ADMIN':
      return '/dashboard/warehouse/orders';
    default:
      return '/auth/sign-in?error=unsupported-role';
  }
}

function parseJwt(token: string) {
  try {
    const base64Url = token.split('.')[1];
    if (!base64Url) return null;
    let base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    while (base64.length % 4 !== 0) {
      base64 += '=';
    }
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(jsonPayload);
  } catch {
    try {
      const base64Url = token.split('.')[1];
      if (!base64Url) return null;
      let base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
      while (base64.length % 4 !== 0) {
        base64 += '=';
      }
      return JSON.parse(atob(base64));
    } catch {
      return null;
    }
  }
}

const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.API_URL ||
  (process.env.NODE_ENV === 'development' ? 'http://127.0.0.1:4001' : '')
).replace(/\/+$/, '');

if (process.env.NODE_ENV === 'production' && !API_BASE_URL) {
  throw new Error(
    '❌ [FATAL CONFIG ERROR] NEXT_PUBLIC_API_URL or API_URL environment variable is required in production! Hardcoded fallbacks are disabled.'
  );
}

async function refreshAccessToken(
  refreshToken: string
): Promise<{ token?: string; refreshToken?: string; isAuthError?: boolean }> {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);

    const res = await fetch(`${API_BASE_URL}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${refreshToken}`
      },
      signal: controller.signal
    });

    clearTimeout(timeoutId);

    if (res.status === 401 || res.status === 403) {
      return { isAuthError: true };
    }

    if (!res.ok) {
      return { isAuthError: false };
    }

    const data = await res.json();
    const payload = data?.data || data || {};
    const token = payload?.token || payload?.access_token || data?.token || data?.access_token;
    if (!token) return { isAuthError: false };

    const newRefreshToken =
      payload?.refreshToken || payload?.refresh_token || data?.refreshToken || data?.refresh_token;

    return {
      token,
      refreshToken: newRefreshToken,
      isAuthError: false
    };
  } catch {
    return { isAuthError: false };
  }
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (request.method === 'OPTIONS') {
    return NextResponse.next();
  }

  if (pathname.startsWith('/api/')) {
    return NextResponse.next();
  }

  let token = request.cookies.get('access_token')?.value;
  const refreshToken =
    request.cookies.get('refreshToken')?.value || request.cookies.get('refresh_token')?.value;
  let payload = token ? parseJwt(token) : null;
  let isRefreshed = false;
  let newRefreshToken: string | undefined;

  const isExpired = !payload || (payload.exp && payload.exp * 1000 < Date.now());

  if (isExpired && refreshToken) {
    const refreshResult = await refreshAccessToken(refreshToken);
    if (refreshResult?.token) {
      token = refreshResult.token;
      payload = parseJwt(token);
      isRefreshed = true;
      newRefreshToken = refreshResult.refreshToken;
    } else if (refreshResult?.isAuthError) {
      const signInUrl = new URL('/auth/sign-in', request.url);
      if (
        pathname.startsWith('/dashboard') &&
        pathname !== '/dashboard/overview' &&
        pathname !== '/dashboard/orders' &&
        pathname !== '/dashboard/warehouse/orders'
      ) {
        signInUrl.searchParams.set('redirect', `${pathname}${request.nextUrl.search || ''}`);
      }
      const response = NextResponse.redirect(signInUrl);
      response.cookies.delete('access_token');
      response.cookies.delete('refreshToken');
      response.cookies.delete('refresh_token');
      return response;
    }
  }

  const userRole = normalizeRole(payload?.role);

  const isAuthenticated =
    !!token && !!payload && (!payload.exp || payload.exp * 1000 >= Date.now());

  if (publicRoutes.some((route) => pathname.startsWith(route))) {
    if (isAuthenticated && !userRole) {
      const response = NextResponse.next();
      response.cookies.delete('access_token');
      response.cookies.delete('refreshToken');
      response.cookies.delete('refresh_token');
      return response;
    }

    if (isAuthenticated) {
      const redirectParam =
        request.nextUrl.searchParams.get('redirect') ||
        request.nextUrl.searchParams.get('callbackUrl') ||
        request.nextUrl.searchParams.get('from');
      const defaultTarget =
        redirectParam &&
        redirectParam.startsWith('/dashboard') &&
        redirectParam !== '/dashboard/overview' &&
        redirectParam !== '/dashboard/orders' &&
        redirectParam !== '/dashboard'
          ? redirectParam
          : getRoleDefaultPath(userRole);
      const response = NextResponse.redirect(new URL(defaultTarget, request.url));
      if (isRefreshed && token) {
        response.cookies.set('access_token', token, {
          path: '/',
          maxAge: 24 * 60 * 60,
          sameSite: 'lax'
        });
        if (newRefreshToken) {
          response.cookies.set('refreshToken', newRefreshToken, {
            path: '/',
            maxAge: 30 * 24 * 60 * 60,
            sameSite: 'lax'
          });
        }
      }
      return response;
    }
    const response = NextResponse.next();
    if (token || refreshToken) {
      response.cookies.delete('access_token');
      response.cookies.delete('refreshToken');
      response.cookies.delete('refresh_token');
    }
    return response;
  }

  // Tạm thời ẩn '/dashboard/orders' -> chuyển hướng về '/dashboard/warehouse/orders'
  if (pathname === '/dashboard/orders' || pathname === '/dashboard/orders/') {
    if (!isAuthenticated) {
      const signInUrl = new URL('/auth/sign-in', request.url);
      signInUrl.searchParams.set('redirect', '/dashboard/warehouse/orders');
      const response = NextResponse.redirect(signInUrl);
      response.cookies.delete('access_token');
      if (!refreshToken) {
        response.cookies.delete('refreshToken');
        response.cookies.delete('refresh_token');
      }
      return response;
    }

    const warehouseOrdersUrl = new URL('/dashboard/warehouse/orders', request.url);
    const response = NextResponse.redirect(warehouseOrdersUrl);
    if (isRefreshed && token) {
      response.cookies.set('access_token', token, {
        path: '/',
        maxAge: 24 * 60 * 60,
        sameSite: 'lax'
      });
      if (newRefreshToken) {
        response.cookies.set('refreshToken', newRefreshToken, {
          path: '/',
          maxAge: 30 * 24 * 60 * 60,
          sameSite: 'lax'
        });
      }
    }
    return response;
  }

  // Chặn tuyệt đối '/dashboard/overview' -> chuyển ngay đến màn hình nhập kho (/dashboard/warehouse/inbound)
  if (pathname === '/dashboard/overview' || pathname === '/dashboard/overview/') {
    if (!isAuthenticated) {
      const signInUrl = new URL('/auth/sign-in', request.url);
      signInUrl.searchParams.set('redirect', '/dashboard/warehouse/inbound');
      const response = NextResponse.redirect(signInUrl);
      response.cookies.delete('access_token');
      if (!refreshToken) {
        response.cookies.delete('refreshToken');
        response.cookies.delete('refresh_token');
      }
      return response;
    }

    const inboundUrl = new URL('/dashboard/warehouse/inbound', request.url);
    const response = NextResponse.redirect(inboundUrl);
    if (isRefreshed && token) {
      response.cookies.set('access_token', token, {
        path: '/',
        maxAge: 24 * 60 * 60,
        sameSite: 'lax'
      });
      if (newRefreshToken) {
        response.cookies.set('refreshToken', newRefreshToken, {
          path: '/',
          maxAge: 30 * 24 * 60 * 60,
          sameSite: 'lax'
        });
      }
    }
    return response;
  }

  if (!isAuthenticated) {
    const signInUrl = new URL('/auth/sign-in', request.url);
    if (
      pathname.startsWith('/dashboard') &&
      pathname !== '/dashboard/overview' &&
      pathname !== '/dashboard/orders' &&
      pathname !== '/dashboard/warehouse/orders'
    ) {
      signInUrl.searchParams.set('redirect', `${pathname}${request.nextUrl.search || ''}`);
    }
    const response = NextResponse.redirect(signInUrl);
    response.cookies.delete('access_token');
    if (!refreshToken) {
      response.cookies.delete('refreshToken');
      response.cookies.delete('refresh_token');
    }
    return response;
  }

  if (!userRole) {
    const response = NextResponse.redirect(
      new URL('/auth/sign-in?error=unsupported-role', request.url)
    );
    response.cookies.delete('access_token');
    response.cookies.delete('refreshToken');
    response.cookies.delete('refresh_token');
    return response;
  }

  if (payload) {
    const matchingRoute = Object.entries(roleRouteMap)
      .filter(([route]) => pathname.startsWith(route))
      .toSorted(([left], [right]) => right.length - left.length)[0];

    if (matchingRoute && !matchingRoute[1].includes(userRole)) {
      const defaultTarget = getRoleDefaultPath(userRole);
      const redirectUrl = new URL(defaultTarget, request.url);
      const response = NextResponse.redirect(redirectUrl);
      if (isRefreshed && token) {
        response.cookies.set('access_token', token, {
          path: '/',
          maxAge: 24 * 60 * 60,
          sameSite: 'lax'
        });
        if (newRefreshToken) {
          response.cookies.set('refreshToken', newRefreshToken, {
            path: '/',
            maxAge: 30 * 24 * 60 * 60,
            sameSite: 'lax'
          });
        }
      }
      return response;
    }
  }

  const requestHeaders = new Headers(request.headers);
  if (isRefreshed && token) {
    requestHeaders.set(
      'cookie',
      `access_token=${token}; refreshToken=${newRefreshToken || refreshToken || ''}`
    );
  }

  const response = NextResponse.next({
    request: {
      headers: requestHeaders
    }
  });

  if (isRefreshed && token) {
    response.cookies.set('access_token', token, {
      path: '/',
      maxAge: 24 * 60 * 60,
      sameSite: 'lax'
    });
    if (newRefreshToken) {
      response.cookies.set('refreshToken', newRefreshToken, {
        path: '/',
        maxAge: 30 * 24 * 60 * 60,
        sameSite: 'lax'
      });
    }
  }

  return response;
}

export const config = {
  matcher: [
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/(api|trpc)(.*)'
  ]
};
