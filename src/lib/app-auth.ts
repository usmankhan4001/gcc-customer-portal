/**
 * Sign-in for the mobile app, alongside the web cookie. A short access token goes in "Authorization: Bearer"; a refresh
 * token buys the next pair and works once. Presenting an already used refresh token means two parties hold the same
 * session, so the whole session is revoked. Clients only: staff need their second factor on the web.
 */
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { jwtVerify, SignJWT } from 'jose';
import { db } from '@/lib/db';
import { appSessions, deviceTokens, users } from '@/lib/db/schema';
import { getJwtSecret } from '@/lib/jwt-secret';
import { recordAudit } from '@/lib/staff/audit';
import { isStaff } from '@/lib/staff/roles';

export const ACCESS_TTL_SECONDS = 15 * 60;
const DAY_MS = 24 * 60 * 60 * 1000;
export const REFRESH_IDLE_MS = 30 * DAY_MS; // unused this long: sign in again
export const REFRESH_MAX_MS = 180 * DAY_MS; // and at the latest this long after signing in
const AUDIENCE = 'gcc-app';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const PLATFORMS = ['android', 'ios', 'web'] as const;
export type Platform = (typeof PLATFORMS)[number];

export interface AppTokens {
  accessToken: string;
  refreshToken: string;
  /** Seconds the access token lasts. */
  expiresIn: number;
}

// Keys derived from JWT_SECRET, so an app token never passes as a web cookie, or the reverse.
const key = (use: 'access' | 'refresh') => createHmac('sha256', getJwtSecret()).update(`gcc-app:${use}`).digest();
const mac = (body: string) => createHmac('sha256', key('refresh')).update(body).digest('base64url');
/** Only this is stored: a copy of the database cannot be used to sign in. */
const hash = (token: string) => createHmac('sha256', key('refresh')).update(`stored:${token}`).digest('hex');

/** "<session id>.<random>.<signature>". The signature stops made-up tokens from revoking anyone's session. */
function mintRefreshToken(sessionId: string): string {
  const body = `${sessionId}.${randomBytes(32).toString('base64url')}`;
  return `${body}.${mac(body)}`;
}

function readRefreshToken(token: unknown): { sessionId: string; token: string } | null {
  if (typeof token !== 'string' || token.length > 300) return null;
  const [sessionId, random, signature, extra] = token.split('.');
  if (!UUID.test(sessionId) || !random || !signature || extra !== undefined) return null;
  const expected = Buffer.from(mac(`${sessionId}.${random}`));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given) ? { sessionId, token } : null;
}

/** The account behind an app session, only while it may use the app: an active client that has not been deleted. */
async function appUser(userId: string) {
  const [user] = await db
    .select({ email: users.email, role: users.role, status: users.account_status, deletedAt: users.deleted_at })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return user && user.status === 'active' && !user.deletedAt && !isStaff(user.role) ? user : null;
}

async function tokensFor(userId: string, sessionId: string, refreshToken: string, now: Date): Promise<AppTokens> {
  const iat = Math.floor(now.getTime() / 1000);
  const accessToken = await new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setAudience(AUDIENCE)
    .setIssuedAt(iat)
    .setExpirationTime(iat + ACCESS_TTL_SECONDS)
    .sign(key('access'));
  return { accessToken, refreshToken, expiresIn: ACCESS_TTL_SECONDS };
}

/** Call only after the person has proved who they are. */
export async function startAppSession(userId: string, device: { name: string; platform: Platform }, now = new Date()) {
  const id = randomUUID();
  const refreshToken = mintRefreshToken(id);
  await db.insert(appSessions).values({
    id,
    user_id: userId,
    token_hash: hash(refreshToken),
    device_name: device.name,
    platform: device.platform,
    created_at: now,
    last_used_at: now,
    expires_at: new Date(now.getTime() + REFRESH_IDLE_MS),
  });
  return tokensFor(userId, id, refreshToken, now);
}

async function revoke(sessionId: string, reason: string, now: Date) {
  const [row] = await db
    .update(appSessions)
    .set({ revoked_at: now, revoked_reason: reason })
    .where(and(eq(appSessions.id, sessionId), isNull(appSessions.revoked_at)))
    .returning({ userId: appSessions.user_id });
  return row ?? null;
}

/**
 * Exchanges a refresh token for a new pair, or null.
 * shortcut: no grace period, so the app must refresh one request at a time. A retry after a lost response counts as
 * reuse and the person signs in again. Add a short grace window if that shows up in support.
 */
export async function refreshAppSession(refreshToken: unknown, now = new Date()): Promise<AppTokens | null> {
  const given = readRefreshToken(refreshToken);
  if (!given) return null;
  const [session] = await db.select().from(appSessions).where(eq(appSessions.id, given.sessionId)).limit(1);
  if (!session || session.revoked_at || session.expires_at <= now) return null;
  if (!(await appUser(session.user_id))) {
    await revoke(session.id, 'account_unavailable', now);
    return null;
  }

  const next = mintRefreshToken(session.id);
  const expires = Math.min(now.getTime() + REFRESH_IDLE_MS, session.created_at.getTime() + REFRESH_MAX_MS);
  // Conditional on the old hash, so a token is exchanged once however many requests race.
  const [rotated] = await db
    .update(appSessions)
    .set({ token_hash: hash(next), last_used_at: now, expires_at: new Date(expires) })
    .where(and(eq(appSessions.id, session.id), eq(appSessions.token_hash, hash(given.token)), isNull(appSessions.revoked_at)))
    .returning({ id: appSessions.id });
  if (!rotated) {
    if (await revoke(session.id, 'reuse_detected', now)) {
      await recordAudit(db, { userId: session.user_id, name: null, role: 'client' }, {
        action: 'app_session.reuse_detected',
        entityType: 'user',
        entityId: session.user_id,
        details: { sessionId: session.id },
      });
    }
    return null;
  }
  return tokensFor(session.user_id, session.id, next, now);
}

/** Checked against the database on every call, so signing out or removing a device takes effect at once. */
export async function verifyAccessToken(token: string) {
  const secret = key('access'); // outside try: misconfiguration must fail loudly
  let userId: string;
  let sessionId: string;
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'], audience: AUDIENCE });
    userId = String(payload.sub);
    sessionId = String(payload.sid);
  } catch {
    return null;
  }
  const [session] = await db.select().from(appSessions).where(eq(appSessions.id, sessionId)).limit(1);
  if (!session || session.user_id !== userId || session.revoked_at || session.expires_at <= new Date()) return null;
  const user = await appUser(userId);
  return user ? { userId, email: user.email ?? '', role: user.role as string } : null;
}

/** Sign-out from the app. `pushToken` also stops notifications to the device being signed out. */
export async function signOutApp(refreshToken: unknown, pushToken?: unknown, now = new Date()): Promise<boolean> {
  const given = readRefreshToken(refreshToken);
  if (!given) return false;
  const row = await revoke(given.sessionId, 'signed_out', now);
  if (row && typeof pushToken === 'string' && pushToken) {
    await db.delete(deviceTokens).where(and(eq(deviceTokens.token, pushToken), eq(deviceTokens.user_id, row.userId)));
  }
  return true;
}

export function listAppDevices(userId: string, now = new Date()) {
  return db
    .select({
      id: appSessions.id,
      name: appSessions.device_name,
      platform: appSessions.platform,
      signedInAt: appSessions.created_at,
      lastUsedAt: appSessions.last_used_at,
    })
    .from(appSessions)
    .where(and(eq(appSessions.user_id, userId), isNull(appSessions.revoked_at), gt(appSessions.expires_at, now)))
    .orderBy(desc(appSessions.last_used_at));
}

/** Removes one of this user's own devices. False when there is no such live session of theirs. */
export async function removeAppDevice(userId: string, sessionId: string, now = new Date()): Promise<boolean> {
  if (!UUID.test(sessionId)) return false;
  const rows = await db
    .update(appSessions)
    .set({ revoked_at: now, revoked_reason: 'removed_device' })
    .where(and(eq(appSessions.id, sessionId), eq(appSessions.user_id, userId), isNull(appSessions.revoked_at)))
    .returning({ id: appSessions.id });
  return rows.length > 0;
}
