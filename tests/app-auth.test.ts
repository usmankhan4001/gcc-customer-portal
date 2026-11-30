// Issue #15: mobile token sign-in alongside the web cookie.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listAppDevices, refreshAppSession, removeAppDevice, startAppSession, verifyAccessToken, REFRESH_MAX_MS } from '@/lib/app-auth';
import { generateToken, hashToken, verifyToken } from '@/lib/auth';
import { appSessions, auditEvents, deviceTokens, events, otpCodes, users } from '@/lib/db/schema';
import { memoryDb } from './helpers/memory-db';

const mem = vi.hoisted(() => ({ current: null as unknown as ReturnType<typeof import('./helpers/memory-db').memoryDb> }));
vi.mock('@/lib/db', () => ({ db: new Proxy({}, { get: (_t, k: string) => (mem.current.db as never)[k] }) }));

let cookie: string | undefined;
let requestHeaders: Record<string, string> = {};
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (cookie ? { value: cookie } : undefined) }),
  headers: async () => new Headers(requestHeaders),
}));

const post = (body: unknown) => new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body) });
const MINUTE = 60_000;
const device = { name: 'Pixel 8', platform: 'android' as const };

function client(extra: Record<string, unknown> = {}) {
  return mem.current.add(users, { whatsapp_number: '+971500000009', role: 'client', ...extra });
}

beforeEach(() => {
  mem.current = memoryDb();
  cookie = undefined;
  requestHeaders = {};
});

describe('OTP sign-in returns tokens', () => {
  const signIn = async (extra: Record<string, unknown> = {}) => {
    mem.current.add(otpCodes, {
      whatsapp_number: '+971500000009',
      otp_hash: hashToken('482913'),
      expires_at: new Date(Date.now() + MINUTE),
    });
    const { POST } = await import('@/app/api/v1/auth/otp/verify/route');
    return POST(post({ phone: '+971 50 000 0009', otp: '482913', deviceName: 'Pixel 8', platform: 'android', ...extra }));
  };

  it('issues a working access token and stores only a hash of the refresh token', async () => {
    const user = client();
    const res = await signIn();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(await verifyAccessToken(body.accessToken)).toMatchObject({ userId: user.id, role: 'client' });
    const [session] = mem.current.rows(appSessions);
    expect(JSON.stringify(session)).not.toContain(body.refreshToken.split('.')[1]);
    expect(mem.current.rows(events).map((e) => e.event_type)).toEqual(['app.installed']);
  });

  it.each([
    ['staff', { role: 'super_admin' }],
    ['disabled', { account_status: 'disabled' }],
  ])('gives no tokens to a %s account', async (_label, extra) => {
    client(extra);
    expect((await signIn()).status).toBe(403);
    expect(mem.current.rows(appSessions)).toHaveLength(0);
  });

  it('rejects a wrong code, and a bad request before the code is used up', async () => {
    client();
    expect((await signIn({ otp: '000000' })).status).toBe(400);
    expect((await signIn({ deviceName: '' })).status).toBe(400);
    expect(mem.current.rows(otpCodes).every((c) => !c.consumed)).toBe(true);
  });
});

describe('refresh', () => {
  it('replaces an expired access token and rotates the refresh token', async () => {
    const user = client();
    const old = await startAppSession(user.id, device, new Date(Date.now() - 60 * MINUTE));
    expect(await verifyAccessToken(old.accessToken)).toBeNull(); // expired

    const { POST } = await import('@/app/api/v1/auth/refresh/route');
    const res = await POST(post({ refreshToken: old.refreshToken }));
    expect(res.status).toBe(200);
    const next = await res.json();
    expect(next.refreshToken).not.toBe(old.refreshToken);
    expect(await verifyAccessToken(next.accessToken)).toMatchObject({ userId: user.id });
    expect((await refreshAppSession(next.refreshToken))?.accessToken).toBeTruthy();
  });

  it('revokes the whole session when an old refresh token is used again', async () => {
    const user = client();
    const first = await startAppSession(user.id, device);
    const second = (await refreshAppSession(first.refreshToken))!;

    expect(await refreshAppSession(first.refreshToken)).toBeNull();
    expect(await refreshAppSession(second.refreshToken)).toBeNull();
    expect(await verifyAccessToken(second.accessToken)).toBeNull();
    expect(mem.current.rows(appSessions)[0].revoked_reason).toBe('reuse_detected');
    expect(mem.current.rows(auditEvents).map((a) => a.action)).toEqual(['app_session.reuse_detected']);
  });

  it('a made-up token fails without revoking anything', async () => {
    const user = client();
    const real = await startAppSession(user.id, device);
    const sid = real.refreshToken.split('.')[0];
    for (const forged of [`${sid}.abc.def`, sid, '', 42, `${real.refreshToken}x`]) {
      expect(await refreshAppSession(forged)).toBeNull();
    }
    expect(mem.current.rows(appSessions)[0].revoked_at).toBeNull();
    expect(await refreshAppSession(real.refreshToken)).not.toBeNull();
  });

  it('a refresh token revoked by sign-out fails, and the device stops receiving push', async () => {
    const user = client();
    const tokens = await startAppSession(user.id, device);
    mem.current.add(deviceTokens, { user_id: user.id, platform: 'android', token: 'fcm-token-1' });

    const logout = await import('@/app/api/v1/auth/logout/route');
    expect((await logout.POST(post({ refreshToken: tokens.refreshToken, pushToken: 'fcm-token-1' }))).status).toBe(200);

    const refresh = await import('@/app/api/v1/auth/refresh/route');
    expect((await refresh.POST(post({ refreshToken: tokens.refreshToken }))).status).toBe(401);
    expect(await verifyAccessToken(tokens.accessToken)).toBeNull();
    expect(mem.current.rows(deviceTokens)).toHaveLength(0);
  });

  it('stops working once the account is disabled, and after the absolute limit', async () => {
    const user = client();
    const tokens = await startAppSession(user.id, device);
    user.account_status = 'disabled';
    expect(await verifyAccessToken(tokens.accessToken)).toBeNull();
    expect(await refreshAppSession(tokens.refreshToken)).toBeNull();

    user.account_status = 'active';
    const signedIn = new Date(Date.now() - REFRESH_MAX_MS - MINUTE);
    const old = await startAppSession(user.id, device, signedIn);
    // Refreshing keeps it alive only up to the limit counted from sign-in.
    const day = 24 * 60 * MINUTE;
    let token = old.refreshToken;
    for (let d = 20; d < 180; d += 20) token = (await refreshAppSession(token, new Date(signedIn.getTime() + d * day)))!.refreshToken;
    expect(await refreshAppSession(token)).toBeNull();
  });
});

describe('alongside the web cookie', () => {
  it('neither kind of token passes as the other', async () => {
    const user = client();
    const app = await startAppSession(user.id, device);
    const web = await generateToken({ userId: user.id, email: '', role: 'client' });
    expect(await verifyToken(app.accessToken)).toBeNull();
    expect(await verifyAccessToken(web)).toBeNull();
  });

  it('accepts a bearer token only when there is no cookie', async () => {
    const { getServerSession } = await import('@/lib/session');
    const user = client();
    const app = await startAppSession(user.id, device);
    requestHeaders = { authorization: `Bearer ${app.accessToken}` };
    expect(await getServerSession()).toMatchObject({ userId: user.id });
    cookie = 'not-a-token';
    expect(await getServerSession()).toBeNull();
  });

  it('rejects the web cookie of a deleted account', async () => {
    const user = client();
    const web = await generateToken({ userId: user.id, email: '', role: 'client' });
    expect(await verifyToken(web)).toMatchObject({ userId: user.id });
    user.deleted_at = new Date();
    expect(await verifyToken(web)).toBeNull();
  });
});

describe('device list', () => {
  it('shows only your own devices and removes only your own', async () => {
    const me = client();
    const other = mem.current.add(users, { whatsapp_number: '+971500000010', role: 'client' });
    const mine = await startAppSession(me.id, device);
    const theirs = await startAppSession(other.id, device);
    const [row] = await listAppDevices(me.id);
    expect(await listAppDevices(me.id)).toHaveLength(1);

    expect(await removeAppDevice(other.id, row.id)).toBe(false);
    cookie = await generateToken({ userId: me.id, email: '', role: 'client' });
    const { DELETE } = await import('@/app/api/v1/auth/devices/[id]/route');
    const params = (id: string) => ({ params: Promise.resolve({ id }) });
    expect((await DELETE(new Request('http://localhost'), params(theirs.refreshToken.split('.')[0]))).status).toBe(404);
    expect((await DELETE(new Request('http://localhost'), params(row.id))).status).toBe(200);
    expect(await refreshAppSession(mine.refreshToken)).toBeNull();
    expect(await refreshAppSession(theirs.refreshToken)).not.toBeNull();
  });
});
