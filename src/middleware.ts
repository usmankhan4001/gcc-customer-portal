import { NextRequest, NextResponse } from 'next/server';
import { jwtVerify, SignJWT } from 'jose';
import { getJwtSecret } from '@/lib/jwt-secret';
import { toStaffRole } from '@/lib/staff/roles';
import { staffExpiry } from '@/lib/staff/timeout';

const PUBLIC_PATHS = [
  '/api/',
  '/_next/',
  '/icons/',
  '/favicon.ico',
  '/icon.png',
  '/manifest.json',
  '/sw.js',
  '/robots.txt',
  '/sitemap.xml',
  '/vault/shared/', // token-authenticated shareable links — not session-gated
];

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname.startsWith(p));
}

async function verifyJwt(token: string): Promise<Record<string, unknown> | null> {
  const secret = getJwtSecret(); // outside try: misconfiguration must fail loudly
  try {
    const { payload } = await jwtVerify(token, secret);
    return payload as unknown as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Activity in the admin pushes a staff session's idle timeout out again, up to the daily maximum. */
async function slideStaffSession(response: NextResponse, payload: Record<string, unknown>) {
  const { role, loginAt } = payload;
  if (!toStaffRole(role as string) || typeof loginAt !== 'number') return response;
  const now = Math.floor(Date.now() / 1000);
  const expires = staffExpiry(loginAt, now);
  if (expires <= now) return response;
  const token = await new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt(now)
    .setExpirationTime(expires)
    .sign(getJwtSecret());
  response.cookies.set('gcc_session', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: expires - now,
  });
  return response;
}

// Real authenticated routes — the `(authenticated)` route group plus
// `/checkout`, which requires login per plan Decision 5 (no guest checkout).
const PROTECTED_PREFIXES = [
  '/dashboard',
  '/services',
  '/vault',
  '/profile',
  '/support',
  '/checkout',
  '/notifications',
  // NOTE: /onboarding is intentionally NOT protected — it IS the registration
  // page and must be accessible to unauthenticated users.
];

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Admin API calls count as activity; each route still does its own authorisation.
  if (pathname.startsWith('/api/admin/')) {
    const token = request.cookies.get('gcc_session')?.value;
    const payload = token ? await verifyJwt(token) : null;
    return payload ? slideStaffSession(NextResponse.next(), payload) : NextResponse.next();
  }

  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }

  const sessionToken = request.cookies.get('gcc_session')?.value;

  // /start/<jurisdiction> is public (quote first, no account); only its /order step needs a signed-in client.
  const needsLogin = PROTECTED_PREFIXES.some((p) => pathname.startsWith(p)) || /^\/start\/[^/]+\/order/.test(pathname);
  if (needsLogin) {
    // Keep the query string so a quote id survives the trip through sign-in.
    const back = pathname + request.nextUrl.search;
    if (!sessionToken) {
      const loginUrl = new URL('/auth', request.url);
      loginUrl.searchParams.set('redirect', back);
      return NextResponse.redirect(loginUrl);
    }

    const payload = await verifyJwt(sessionToken);
    if (!payload) {
      const loginUrl = new URL('/auth', request.url);
      loginUrl.searchParams.set('redirect', back);
      const response = NextResponse.redirect(loginUrl);
      response.cookies.delete('gcc_session');
      return response;
    }

    const response = NextResponse.next();
    response.headers.set('x-user-id', (payload.sub as string) || '');
    response.headers.set('x-user-email', (payload.email as string) || '');
    response.headers.set('x-user-role', (payload.role as string) || '');
    return response;
  }

  if (pathname.startsWith('/admin')) {
    // Signed out or timed out: back to the staff sign-in, remembering where they were.
    const signIn = new URL('/staff/login', request.url);
    signIn.searchParams.set('redirect', pathname + request.nextUrl.search);
    if (!sessionToken) {
      return NextResponse.redirect(signIn);
    }

    const payload = await verifyJwt(sessionToken);
    if (!payload) {
      const response = NextResponse.redirect(signIn);
      response.cookies.delete('gcc_session');
      return response;
    }

    const role = payload.role as string;
    // Any staff role may enter /admin; what each may see and do is decided per page and per API route.
    if (!toStaffRole(role)) {
      return NextResponse.redirect(new URL('/', request.url));
    }

    const response = NextResponse.next();
    response.headers.set('x-user-id', (payload.sub as string) || '');
    response.headers.set('x-user-email', (payload.email as string) || '');
    response.headers.set('x-user-role', role);
    return slideStaffSession(response, payload);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
};
