import { SignJWT, jwtVerify } from 'jose';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'crypto';

import { getJwtSecret } from '@/lib/jwt-secret';
import { isStaff } from '@/lib/staff/roles';
import { staffExpiry } from '@/lib/staff/timeout';

export interface TokenPayload {
  userId: string;
  email: string;
  role: string;
  /** Staff only: the authenticator code was checked for this session. */
  mfa?: boolean;
  /** Staff only: when the person signed in (epoch seconds). Caps how long activity can extend the session. */
  loginAt?: number;
}

export async function generateToken(payload: TokenPayload): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const staff = isStaff(payload.role);
  const claims = staff ? { ...payload, loginAt: now } : payload;
  return new SignJWT(claims as unknown as Record<string, unknown>)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt(now)
    .setExpirationTime(staff ? staffExpiry(now, now) : '7d')
    .setSubject(payload.userId)
    .sign(getJwtSecret());
}

export async function verifyToken(
  token: string
): Promise<TokenPayload | null> {
  const secret = getJwtSecret(); // outside try: a missing prod secret must be loud, not a silent "invalid token"
  try {
    const { payload } = await jwtVerify(token, secret);
    return {
      userId: payload.sub as string,
      email: payload.email as string,
      role: payload.role as string,
      mfa: payload.mfa === true,
      loginAt: typeof payload.loginAt === 'number' ? payload.loginAt : undefined,
    };
  } catch {
    return null;
  }
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function generateMagicToken(): string {
  return randomBytes(32).toString('hex');
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derivedKey = scryptSync(password, salt, 64);
  return `${salt}:${derivedKey.toString('hex')}`;
}

export function verifyPassword(password: string, combinedHash: string): boolean {
  try {
    const [salt, keyHex] = combinedHash.split(':');
    if (!salt || !keyHex) return false;
    const key = Buffer.from(keyHex, 'hex');
    const derivedKey = scryptSync(password, salt, 64);
    return timingSafeEqual(key, derivedKey);
  } catch {
    return false;
  }
}
