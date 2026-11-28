import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateToken, hashPassword } from '@/lib/auth';
import { middleware } from '@/middleware';

let rows: unknown[] = [];
const chain: Record<string, unknown> = {};
for (const m of ['from', 'where', 'limit']) chain[m] = () => chain;
chain.then = (resolve: (v: unknown) => unknown) => resolve(rows);
const write: Record<string, unknown> = {};
for (const m of ['set', 'values', 'where', 'returning']) write[m] = () => write;
write.then = (resolve: (v: unknown) => unknown) => resolve([]);
vi.mock('@/lib/db', () => ({ db: { select: () => chain, update: () => write, insert: () => write } }));

let jar: Record<string, string> = {};
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar[k] ? { value: jar[k] } : undefined),
    set: (k: string, v: string) => {
      jar[k] = v;
    },
  }),
}));

const PROD_SECRET = 'a-private-production-secret';
const page = (path: string, token?: string) =>
  new NextRequest(`http://localhost${path}`, token ? { headers: { cookie: `gcc_session=${token}` } } : undefined);
const allowed = (res: Response) => res.headers.get('x-middleware-next') === '1';
const kyc = async () => {
  const { POST } = await import('@/app/api/admin/kyc/review/route');
  const body = JSON.stringify({ document_id: 'd1', status: 'approved', notify_whatsapp: false });
  return POST(new Request('http://localhost/api/admin/kyc/review', { method: 'POST', body }) as never);
};

beforeEach(() => {
  jar = {};
  rows = [];
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('JWT_SECRET', PROD_SECRET);
  vi.stubEnv('REQUIRE_STAFF_2FA', 'false');
});
afterEach(() => vi.unstubAllEnvs());

describe('admin access after the hardening', () => {
  it('super_admin signs in with email and password, then reaches /admin and admin APIs', async () => {
    rows = [{ id: 'a1', email: 'admin@example.com', role: 'super_admin', status: 'active', password_hash: hashPassword('right-password') }];
    const { POST } = await import('@/app/api/auth/login/route');
    const body = JSON.stringify({ identifier: 'Admin@Example.com', password: 'right-password' });
    const res = await POST(new Request('http://localhost/api/auth/login', { method: 'POST', body }));
    expect(res.status).toBe(200);
    expect(allowed(await middleware(page('/admin', jar.gcc_session)))).toBe(true);
    expect((await kyc()).status).toBe(200);
  });

  it('rejects anonymous callers and clients on admin pages and the KYC review API', async () => {
    expect((await kyc()).status).toBe(401);
    jar.gcc_session = await generateToken({ userId: 'u1', email: '', role: 'client' });
    expect((await kyc()).status).toBe(401);
    expect(allowed(await middleware(page('/admin', jar.gcc_session)))).toBe(false);
  });

  it('rejects a token signed with the old public fallback secret', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('JWT_SECRET', '');
    const forged = await generateToken({ userId: 'x', email: '', role: 'super_admin' });
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('JWT_SECRET', PROD_SECRET);
    expect(allowed(await middleware(page('/admin', forged)))).toBe(false);
  });

  it('keeps public pages up, and fails protected ones loudly, when JWT_SECRET is missing', async () => {
    vi.stubEnv('JWT_SECRET', '');
    expect(allowed(await middleware(page('/tools', 'x')))).toBe(true);
    await expect(middleware(page('/dashboard', 'x'))).rejects.toThrow(/JWT_SECRET/);
  });
});
