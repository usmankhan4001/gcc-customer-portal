import { cookies, headers } from 'next/headers';
import { verifyAccessToken } from '@/lib/app-auth';
import { verifyToken } from '@/lib/auth';

export interface ServerSession {
  userId: string;
  email: string;
  role: string;
}

/**
 * Identity of the current request: the verified gcc_session cookie or, only when there is no cookie, the app's signed
 * "Authorization: Bearer" access token. Never trust any other request header: clients can send anything, and /api/
 * paths are not covered by src/middleware.ts.
 */
export async function getServerSession(): Promise<ServerSession | null> {
  const token = (await cookies()).get('gcc_session')?.value;
  if (!token) {
    let authorization: string | null;
    try {
      authorization = (await headers()).get('authorization');
    } catch {
      return null; // no readable headers: signed out
    }
    const bearer = /^Bearer (\S+)$/.exec(authorization ?? '')?.[1];
    return bearer ? verifyAccessToken(bearer) : null;
  }

  const payload = await verifyToken(token);
  if (!payload?.userId) return null;

  return { userId: payload.userId, email: payload.email ?? '', role: payload.role ?? 'client' };
}
