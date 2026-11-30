// Issues #16 and #9: push to app devices and browsers, and the routes that feed it. Nothing leaves the machine.
import { generateKeyPairSync } from 'node:crypto';
import { importSPKI, jwtVerify } from 'jose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startAppSession } from '@/lib/app-auth';
import { deviceTokens, events, notifications, pushSubscriptions, users } from '@/lib/db/schema';
import { deliverClientMessage, queueClientMessage } from '@/lib/notify/send';
import { sendPushToUser } from '@/lib/push';
import { memoryDb } from './helpers/memory-db';

const mem = vi.hoisted(() => ({ current: null as unknown as ReturnType<typeof import('./helpers/memory-db').memoryDb> }));
vi.mock('@/lib/db', () => ({ db: new Proxy({}, { get: (_t, k: string) => (mem.current.db as never)[k] }) }));
const webSend = vi.hoisted(() => vi.fn());
vi.mock('web-push', () => ({ default: { setVapidDetails: vi.fn(), sendNotification: webSend } }));
let requestHeaders: Record<string, string> = {};
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(requestHeaders),
}));

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const account = { project_id: 'gcc-test', client_email: 'push@gcc-test.example', private_key: privateKey };

const TOKEN = 'android-device-token-0001';
let fcmReply: () => Response;
const fetchMock = vi.fn(async (url: string, _init: RequestInit) =>
  url.startsWith('https://oauth2.') ? Response.json({ access_token: 'google-token', expires_in: 3600 }) : fcmReply()
);

function configure() {
  vi.stubEnv('FCM_SERVICE_ACCOUNT_JSON', JSON.stringify(account));
  vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'test-public');
  vi.stubEnv('VAPID_PRIVATE_KEY', 'test-private');
}

function userWithDevices() {
  const user = mem.current.add(users, { whatsapp_number: '+971500000011', role: 'client' });
  mem.current.add(deviceTokens, { user_id: user.id, platform: 'android', token: TOKEN });
  mem.current.add(pushSubscriptions, { user_id: user.id, endpoint: 'https://push.example/abc', p256dh_key: 'k', auth_key: 'a' });
  return user;
}

const request = (body: unknown, method = 'POST') =>
  new Request('http://localhost/api', { method, body: JSON.stringify(body) });

beforeEach(() => {
  mem.current = memoryDb();
  requestHeaders = {};
  fcmReply = () => Response.json({ name: 'projects/gcc-test/messages/1' });
  fetchMock.mockClear();
  webSend.mockReset().mockResolvedValue({});
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('sendPushToUser', () => {
  it('delivers to one Android token and one browser subscription', async () => {
    configure();
    const user = userWithDevices();
    expect(await sendPushToUser(user.id, { title: 'Update', body: 'Hello', url: '/vault', tag: 't1' })).toEqual({ sent: 2, failed: 0 });
    expect(webSend).toHaveBeenCalledTimes(1);

    const [signIn, send] = fetchMock.mock.calls;
    const assertion = (signIn[1].body as URLSearchParams).get('assertion')!;
    const { payload } = await jwtVerify(assertion, await importSPKI(publicKey, 'RS256'), {
      issuer: account.client_email,
      audience: 'https://oauth2.googleapis.com/token',
    });
    expect(payload.scope).toBe('https://www.googleapis.com/auth/firebase.messaging');
    expect(send[0]).toBe('https://fcm.googleapis.com/v1/projects/gcc-test/messages:send');
    expect(send[1].headers).toMatchObject({ Authorization: 'Bearer google-token' });
    expect(JSON.parse(send[1].body as string).message).toMatchObject({
      token: TOKEN,
      notification: { title: 'Update', body: 'Hello' },
      data: { url: '/vault' },
    });
  });

  it.each([
    ['unregistered', 404, [{ errorCode: 'UNREGISTERED' }]],
    ['a malformed token', 400, [{ errorCode: 'INVALID_ARGUMENT' }, { fieldViolations: [{ field: 'message.token' }] }]],
  ])('removes a device token that is %s, and an expired browser subscription', async (_l, status, details) => {
    configure();
    const user = userWithDevices();
    fcmReply = () => Response.json({ error: { details } }, { status });
    webSend.mockRejectedValue({ statusCode: 410 });
    expect(await sendPushToUser(user.id, { title: 'a', body: 'b' })).toEqual({ sent: 0, failed: 2 });
    expect(mem.current.rows(deviceTokens)).toHaveLength(0);
    expect(mem.current.rows(pushSubscriptions)).toHaveLength(0);
  });

  it('keeps tokens after errors that are not about the token', async () => {
    configure();
    const user = userWithDevices();
    webSend.mockRejectedValue({ statusCode: 500 });
    for (const [status, details] of [[500, []], [400, [{ errorCode: 'INVALID_ARGUMENT', fieldViolations: [{ field: 'message.data' }] }]]] as const) {
      fcmReply = () => Response.json({ error: { details } }, { status });
      await sendPushToUser(user.id, { title: 'a', body: 'b' });
    }
    expect(mem.current.rows(deviceTokens)).toHaveLength(1);
    expect(mem.current.rows(pushSubscriptions)).toHaveLength(1);
  });

  it('does nothing without keys, and never throws', async () => {
    vi.stubEnv('FCM_SERVICE_ACCOUNT_JSON', '');
    vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', '');
    const user = userWithDevices();
    expect(await sendPushToUser(user.id, { title: 'a', body: 'b' })).toEqual({ sent: 0, failed: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(webSend).not.toHaveBeenCalled();

    vi.stubEnv('FCM_SERVICE_ACCOUNT_JSON', 'not json');
    await expect(sendPushToUser(user.id, { title: 'a', body: 'b' })).resolves.toEqual({ sent: 0, failed: 0 });
    configure();
    mem.current = { db: { select: () => { throw new Error('db down'); } } } as never;
    await expect(sendPushToUser(user.id, { title: 'a', body: 'b' })).resolves.toEqual({ sent: 0, failed: 0 });
  });
});

describe('client messages', () => {
  const message = (category: 'payment' | 'milestone', type: 'info' | 'success') =>
    ({ title: 't', message: 'm', type, category, link: '/dashboard', dedupeKey: `${category}-${type}`, channels: [] }) as never;

  it('are pushed and the result recorded; "payment received" is left to the payment webhook', async () => {
    configure();
    const user = userWithDevices();
    for (const m of [message('milestone', 'info'), message('payment', 'success'), message('payment', 'info')]) {
      await deliverClientMessage((await queueClientMessage(mem.current.db as never, user.id, m))!);
    }
    expect(webSend).toHaveBeenCalledTimes(2); // the middle one is skipped; a refund notice is not
    expect(mem.current.rows(notifications).map((n) => n.push_status)).toEqual(['sent', 'not_sent', 'sent']);
  });
});

describe('device registration', () => {
  const signedIn = async (number: string) => {
    const user = mem.current.add(users, { whatsapp_number: number, role: 'client' });
    const { accessToken } = await startAppSession(user.id, { name: 'Phone', platform: 'android' });
    return { user, headers: { authorization: `Bearer ${accessToken}` } };
  };

  it('needs a session, belongs to whoever is signed in, and records each signal once', async () => {
    const { POST, DELETE } = await import('@/app/api/v1/devices/route');
    expect((await POST(request({ token: TOKEN, platform: 'android' }))).status).toBe(401);

    const a = await signedIn('+971500000012');
    const b = await signedIn('+971500000013');
    requestHeaders = a.headers;
    expect((await POST(request({ token: 'short', platform: 'android' }))).status).toBe(400);
    await POST(request({ token: TOKEN, platform: 'android' }));
    await POST(request({ token: TOKEN, platform: 'android' }));
    expect(mem.current.rows(events).map((e) => e.event_type).sort()).toEqual(['app.installed', 'push.opted_in']);

    requestHeaders = b.headers;
    await POST(request({ token: TOKEN, platform: 'android' }));
    expect(mem.current.rows(deviceTokens).map((d) => d.user_id)).toEqual([b.user.id]);

    requestHeaders = a.headers; // no longer theirs
    await DELETE(request({ token: TOKEN }, 'DELETE'));
    expect(mem.current.rows(deviceTokens)).toHaveLength(1);
  });

  it('install reports are recorded once per account, and anonymously when signed out', async () => {
    const { POST } = await import('@/app/api/v1/app/installed/route');
    expect(await (await POST(request({ platform: 'web' }))).json()).toEqual({ recorded: false });
    const a = await signedIn('+971500000014');
    requestHeaders = a.headers;
    await POST(request({ platform: 'web' }));
    await POST(request({ platform: 'web' }));
    expect(mem.current.rows(events).map((e) => e.user_id)).toEqual([null, a.user.id]);
  });

  it('changes only your own alert choices', async () => {
    const { PATCH } = await import('@/app/api/v1/me/alerts/route');
    const a = await signedIn('+971500000015');
    const b = await signedIn('+971500000016');
    requestHeaders = a.headers;
    expect((await PATCH(request({ email: 'no' }, 'PATCH'))).status).toBe(400);
    expect((await PATCH(request({ email: false, role: 'super_admin' }, 'PATCH'))).status).toBe(200);
    expect(a.user).toMatchObject({ email_alerts_enabled: false, whatsapp_alerts_enabled: true, role: 'client' });
    expect(b.user.email_alerts_enabled).toBe(true);
  });
});

describe('browser subscription', () => {
  it('stores only https push-service addresses and records the opt-in', async () => {
    const { generateToken } = await import('@/lib/auth');
    const headers = await import('next/headers');
    const user = mem.current.add(users, { whatsapp_number: '+971500000017', role: 'client' });
    const token = await generateToken({ userId: user.id, email: '', role: 'client' });
    vi.spyOn(headers, 'cookies').mockResolvedValue({ get: () => ({ value: token }) } as never);
    const { POST } = await import('@/app/api/push/subscribe/route');
    const keys = { p256dh: 'k', auth: 'a' };
    for (const endpoint of ['http://push.example/a', 'https://localhost/a', 'https://127.0.0.1/a', 'https://[::1]/a', 'https://db/a', 7]) {
      expect((await POST(request({ endpoint, keys }))).status).toBe(400);
    }
    expect((await POST(request({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys }))).status).toBe(200);
    expect(mem.current.rows(pushSubscriptions)).toHaveLength(1);
    expect(mem.current.rows(events).map((e) => e.event_type)).toEqual(['push.opted_in']);
  });
});
