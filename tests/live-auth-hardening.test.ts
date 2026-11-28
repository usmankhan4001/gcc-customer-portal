import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateToken, hashToken } from '@/lib/auth';
import { leads, otpCodes, pushSubscriptions, users } from '@/lib/db/schema';
import { rateLimit } from '@/lib/rate-limit';
import { safeRedirectPath } from '@/lib/safe-redirect';

// Recording drizzle-style stub: every query is logged in `ops`; `handler` decides what it returns.
type Op = { kind: string; table?: unknown; values?: Record<string, unknown>; where?: unknown };
let ops: Op[] = [];
let handler: (op: Op) => unknown[] = () => [];

function chain(kind: string, table?: unknown) {
  const op: Op = { kind, table };
  const c: Record<string, unknown> = {};
  c.from = (t: unknown) => ((op.table = t), c);
  c.values = (v: Record<string, unknown>) => ((op.values = v), c);
  c.set = (v: Record<string, unknown>) => ((op.values = v), c);
  c.where = (w: unknown) => ((op.where = w), c);
  for (const m of ['orderBy', 'limit', 'returning', 'onConflictDoNothing']) c[m] = () => c;
  c.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
    ops.push(op);
    try {
      return resolve(handler(op));
    } catch (e) {
      return reject?.(e);
    }
  };
  return c;
}

let cookieJar: Record<string, string> = {};
let requestHeaders: Record<string, string> = {};
const setCookie = vi.fn();
const generateToolPDF = vi.fn();
const sendToolResultEmail = vi.fn();

vi.mock('@/lib/db', () => ({
  db: {
    select: () => chain('select'),
    insert: (t: unknown) => chain('insert', t),
    update: (t: unknown) => chain('update', t),
    delete: (t: unknown) => chain('delete', t),
  },
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (k: string) => (cookieJar[k] ? { value: cookieJar[k] } : undefined), set: setCookie }),
  headers: async () => new Headers(requestHeaders),
}));
vi.mock('@/lib/posthog-server', () => ({ captureServerEvent: vi.fn(), identifyServer: vi.fn() }));
vi.mock('@/lib/pdf', () => ({ generateToolPDF: (...a: unknown[]) => generateToolPDF(...a) }));
vi.mock('@/lib/r2', () => ({ getPresignedDownloadUrl: async () => 'https://download.example/x' }));
vi.mock('@/lib/email', () => ({ sendToolResultEmail: (...a: unknown[]) => sendToolResultEmail(...a) }));

const dialect = new PgDialect();
const only = (kind: string, table: unknown) => ops.filter((o) => o.kind === kind && o.table === table);
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('http://localhost/api', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...headers },
  }) as never;

beforeEach(() => {
  ops = [];
  handler = () => [];
  cookieJar = {};
  requestHeaders = {};
  setCookie.mockClear();
  generateToolPDF.mockReset().mockResolvedValue({ r2Key: 'pdfs/k.pdf' });
  sendToolResultEmail.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

// ---------------------------------------------------------------------------
describe('getServerSession', () => {
  it('ignores a forged x-user-id header when there is no cookie', async () => {
    requestHeaders = { 'x-user-id': 'victim', 'x-user-role': 'admin' };
    const { getServerSession } = await import('@/lib/session');
    expect(await getServerSession()).toBeNull();
  });

  it('uses the verified cookie, not a conflicting header', async () => {
    cookieJar.gcc_session = await generateToken({ userId: 'u1', email: 'a@b.co', role: 'client' });
    requestHeaders = { 'x-user-id': 'victim', 'x-user-role': 'admin' };
    const { getServerSession } = await import('@/lib/session');
    expect(await getServerSession()).toEqual({ userId: 'u1', email: 'a@b.co', role: 'client' });
  });

  it('rejects a tampered cookie', async () => {
    cookieJar.gcc_session = (await generateToken({ userId: 'u1', email: '', role: 'client' })) + 'x';
    const { getServerSession } = await import('@/lib/session');
    expect(await getServerSession()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
describe('POST /api/auth/verify-otp attempts and atomic consume', () => {
  const candidate = (id: string) => ({ id, otp_hash: hashToken('654321') });
  const run = async (otp: string) => {
    const { POST } = await import('@/app/api/auth/verify-otp/route');
    return POST(post({ phone: '+971500000001', otp }));
  };
  const withCode = (id: string) => (op: Op) => {
    if (op.kind === 'select' && op.table === otpCodes) return [candidate(id)];
    if (op.kind === 'update' && op.table === otpCodes) return [{ id }];
    if (op.kind === 'select' && op.table === users) return [{ id: 'u1', role: 'client', full_name: 'A' }];
    return [];
  };

  it('locks a code after 5 wrong guesses, even for the right code; a new code works', async () => {
    handler = withCode('locked');
    for (let i = 0; i < 5; i++) expect((await run('000000')).status).toBe(400);
    expect((await run('654321')).status).toBe(429);
    expect(setCookie).not.toHaveBeenCalled();
    expect(ops.filter((o) => o.kind === 'update' && o.values?.consumed)).toHaveLength(0);
    handler = withCode('fresh');
    expect((await run('654321')).status).toBe(200);
  });

  it('succeeds for the right code and sets the session cookie', async () => {
    handler = withCode('good');
    const res = await run('654321');
    expect(res.status).toBe(200);
    expect(setCookie).toHaveBeenCalledTimes(1);
    expect(dialect.sqlToQuery(only('update', otpCodes)[0].where as never).params).toContain(false); // consumed = false guard
  });

  it('loses the race: if another request already consumed the code, no session is issued', async () => {
    handler = (op) => (op.kind === 'select' && op.table === otpCodes ? [candidate('raced')] : []);
    const res = await run('654321');
    expect(res.status).toBe(400);
    expect(setCookie).not.toHaveBeenCalled();
  });

  it('returns 500 and no session when the user lookup fails (no fallback account)', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    handler = (op) => {
      if (op.kind === 'select' && op.table === users) throw new Error('db down');
      return withCode('dbfail')(op);
    };
    const res = await run('654321');
    quiet.mockRestore();
    expect(res.status).toBe(500);
    expect(setCookie).not.toHaveBeenCalled();
  });

  it('never writes the OTP hash to the logs', async () => {
    const spies = (['log', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    handler = withCode('quiet');
    await run('000000');
    await run('654321');
    const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    spies.forEach((s) => s.mockRestore());
    expect(logged).not.toContain(hashToken('654321'));
    expect(logged).not.toContain(hashToken('000000'));
  });
});

// ---------------------------------------------------------------------------
describe('rate limits', () => {
  it('send-otp: 4th code for the same number within the window is 429', async () => {
    const { POST } = await import('@/app/api/auth/send-otp/route');
    const send = () => POST(post({ phone: '+971500000002' }, { 'x-forwarded-for': '10.0.0.2' }));
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429);
  });

  it('login: 6th attempt for the same identifier and IP is 429', async () => {
    const { POST } = await import('@/app/api/auth/login/route');
    const attempt = () => POST(post({ identifier: 'victim@example.com', password: 'guess' }, { 'x-forwarded-for': '10.0.0.3' }));
    for (let i = 0; i < 5; i++) expect((await attempt()).status).toBe(401);
    expect((await attempt()).status).toBe(429);
  });

  it('send-otp: extra "+" signs do not open a new bucket for the same number', async () => {
    const { POST } = await import('@/app/api/auth/send-otp/route');
    const send = (phone: string) => POST(post({ phone }, { 'x-forwarded-for': '10.0.0.4' }));
    for (const phone of ['+971500000003', '971500000003', '+9715+00000003']) expect((await send(phone)).status).toBe(200);
    expect((await send('+97150+0000003')).status).toBe(429);
  });

  it('send-otp: at most 10 codes per number per day', async () => {
    vi.useFakeTimers();
    const { POST } = await import('@/app/api/auth/send-otp/route');
    const send = () => POST(post({ phone: '+971500000005' }, { 'x-forwarded-for': '10.0.0.5' }));
    for (let i = 0; i < 10; i++) {
      expect((await send()).status).toBe(200);
      vi.advanceTimersByTime(16 * 60 * 1000);
    }
    expect((await send()).status).toBe(429);
    vi.useRealTimers();
  });

  it('login: rotating the client IP does not allow unlimited guesses on one account', async () => {
    const { POST } = await import('@/app/api/auth/login/route');
    const attempt = (i: number) =>
      POST(post({ identifier: 'admin@example.com', password: 'guess' }, { 'cf-connecting-ip': `10.1.0.${i}` }));
    for (let i = 0; i < 30; i++) expect((await attempt(i)).status).toBe(401);
    expect((await attempt(30)).status).toBe(429);
  });

  it('rateLimit window slides', () => {
    vi.useFakeTimers();
    expect(rateLimit('k', 2, 1000)).toBe(true);
    expect(rateLimit('k', 2, 1000)).toBe(true);
    expect(rateLimit('k', 2, 1000)).toBe(false);
    vi.advanceTimersByTime(1001);
    expect(rateLimit('k', 2, 1000)).toBe(true);
    vi.useRealTimers();
  });
});

// ---------------------------------------------------------------------------
describe('safeRedirectPath', () => {
  it.each(['/dashboard', '/vault?x=1', '/a/b'])('keeps %s', (p) => expect(safeRedirectPath(p)).toBe(p));
  it.each(['//evil.com', 'https://evil.com', '/\\evil.com', 'javascript:alert(1)', '', '/ok\nbad'])(
    'replaces %j with the fallback',
    (p) => expect(safeRedirectPath(p)).toBe('/dashboard')
  );
  it('handles null and a custom fallback', () => {
    expect(safeRedirectPath(null)).toBe('/dashboard');
    expect(safeRedirectPath('//x', '/home')).toBe('/home');
  });
});

// ---------------------------------------------------------------------------
describe('POST /api/push/unsubscribe', () => {
  it('requires a session', async () => {
    const { POST } = await import('@/app/api/push/unsubscribe/route');
    const res = await POST(post({ endpoint: 'https://push.example/e1' }));
    expect(res.status).toBe(401);
    expect(ops).toHaveLength(0);
  });

  it('deletes only the caller\'s own subscription', async () => {
    cookieJar.gcc_session = await generateToken({ userId: 'u1', email: '', role: 'client' });
    const { POST } = await import('@/app/api/push/unsubscribe/route');
    const res = await POST(post({ endpoint: 'https://push.example/e1' }));
    expect(res.status).toBe(200);
    const [del] = only('delete', pushSubscriptions);
    expect(dialect.sqlToQuery(del.where as never).params).toEqual(['https://push.example/e1', 'u1']);
  });
});

// ---------------------------------------------------------------------------
describe('POST /api/leads/capture', () => {
  it('does not return another visitor\'s stored data', async () => {
    handler = (op) => {
      if (op.kind === 'select' && op.table === leads) return [{ id: 'old', email: 'old@secret.example', whatsapp_number: '+971500000009' }];
      if (op.kind === 'insert' && op.table === leads) return [{ id: 'new', email: 'old@secret.example', whatsapp_number: '+971500000009', source_tool: 'tax-calculator' }];
      return [];
    };
    const { POST } = await import('@/app/api/leads/capture/route');
    const res = await POST(post({ source_tool: 'tax-calculator', whatsapp_number: '+971500000009' }));
    expect(res.status).toBe(200);
    const text = JSON.stringify(await res.json());
    expect(text).toContain('"id":"new"');
    expect(text).not.toContain('old@secret.example');
  });
});

// ---------------------------------------------------------------------------
describe('POST /api/pdf/generate', () => {
  const body = { lead_id: 'l1', title: 'Result', rows: [{ label: 'a', value: 'b' }], email_it: true };
  const leadHandler = (op: Op) => (op.kind === 'select' && op.table === leads ? [{ id: 'l1', email: 'a@b.co', source_tool: 'tax-calculator' }] : []);

  it('is closed to anonymous callers', async () => {
    handler = leadHandler;
    const { POST } = await import('@/app/api/pdf/generate/route');
    const res = await POST(post(body));
    expect(res.status).toBe(401);
    expect(generateToolPDF).not.toHaveBeenCalled();
    expect(ops).toHaveLength(0);
  });

  it('is closed to non-admin sessions', async () => {
    cookieJar.gcc_session = await generateToken({ userId: 'u1', email: '', role: 'client' });
    const { POST } = await import('@/app/api/pdf/generate/route');
    expect((await POST(post(body))).status).toBe(401);
  });

  it('succeeds for an admin and survives an email failure', async () => {
    cookieJar.gcc_session = await generateToken({ userId: 'a1', email: 'a@x.co', role: 'admin' });
    // Admin routes check the account in the database, not only the cookie.
    vi.stubEnv('REQUIRE_STAFF_2FA', 'false');
    handler = (op) => (op.kind === 'select' && op.table === users ? [{ id: 'a1', role: 'admin', status: 'active' }] : leadHandler(op));
    sendToolResultEmail.mockRejectedValue(new Error('resend down'));
    const { POST } = await import('@/app/api/pdf/generate/route');
    const res = await POST(post(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: 'https://download.example/x', emailed: false });
  });
});
