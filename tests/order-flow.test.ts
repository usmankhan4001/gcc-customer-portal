/** Checkout rules on the server: WhatsApp verification, what must happen before Stripe, and the first dashboard task. */
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditEvents, companies, orders, otpCodes, quotes, userConsents, users } from '@/lib/db/schema';

type Op = { kind: string; table?: unknown; values?: Record<string, unknown>; where?: unknown };
let ops: Op[] = [];
let handler: (op: Op) => unknown[] = () => [];
const stripeLog: string[] = [];

function chain(kind: string, table?: unknown) {
  const op: Op = { kind, table };
  const c: Record<string, unknown> = {};
  c.from = (t: unknown) => ((op.table = t), c);
  c.values = (v: Record<string, unknown>) => ((op.values = v), c);
  c.set = (v: Record<string, unknown>) => ((op.values = v), c);
  c.where = (w: unknown) => ((op.where = w), c);
  for (const m of ['orderBy', 'limit', 'returning']) c[m] = () => c;
  c.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
    ops.push(op);
    stripeLog.push(`${kind}`);
    try {
      return resolve(handler(op));
    } catch (e) {
      return reject?.(e);
    }
  };
  return c;
}

vi.mock('@/lib/db', () => {
  const db = {
    select: () => chain('select'),
    insert: (t: unknown) => chain('insert', t),
    update: (t: unknown) => chain('update', t),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const result = await fn(db);
      stripeLog.push('commit');
      return result;
    },
  };
  return { db };
});
let signedIn: string | null = 'u1';
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => (signedIn ? { value: 't' } : undefined) }) }));
vi.mock('@/lib/auth', () => ({
  verifyToken: async () => (signedIn ? { userId: signedIn, role: 'client' } : null),
  hashToken: (s: string) => `h:${s}`,
}));
const sendWhatsAppOtp = vi.fn();
vi.mock('@/lib/whatsapp', () => ({
  getWhatsAppConfig: () => ({ isConfigured: true }),
  sendWhatsAppOtp: (...a: unknown[]) => sendWhatsAppOtp(...a),
  sendTextMessage: async () => ({ success: false }),
}));
const createCheckoutSession = vi.fn();
const closeCheckoutSession = vi.fn();
vi.mock('@/lib/stripe', () => ({
  createCheckoutSession: (...a: unknown[]) => {
    stripeLog.push('stripe');
    return createCheckoutSession(...a);
  },
  closeCheckoutSession: (...a: unknown[]) => closeCheckoutSession(...a),
}));
vi.mock('@/lib/posthog-server', () => ({ captureServerEvent: vi.fn() }));
const alertScreeners = vi.fn();
vi.mock('@/lib/orders/screening-alert', () => ({ alertScreeners: (...a: unknown[]) => alertScreeners(...a) }));
vi.mock('@/lib/catalog/load', () => ({
  loadCatalog: async () => ({
    packages: [{ jurisdiction: 'hong-kong', key: 'self_ubo', name: 'Self as UBO', tier: 'tier_1_self', price_cents: 150000, currency: 'usd', active: true, timeline_min_days: 17, timeline_max_days: 25, timeline_note: null }],
    addons: [],
    requirements: [],
  }),
}));

const dialect = new PgDialect();
const params = (op: Op) => dialect.sqlToQuery(op.where as never).params;
const of = (kind: string, table: unknown) => ops.filter((o) => o.kind === kind && o.table === table);
let ip = 0;
// A new IP and user per test keeps the in-memory rate limiter from carrying over.
const request = (url: string, method: string, body: unknown) =>
  new Request(`http://localhost${url}`, { method, body: JSON.stringify(body), headers: { 'x-forwarded-for': `10.0.0.${ip}` } });

beforeEach(() => {
  ops = [];
  stripeLog.length = 0;
  handler = () => [];
  ip += 1;
  signedIn = `u${ip}`;
  sendWhatsAppOtp.mockReset().mockResolvedValue({ success: true });
  createCheckoutSession.mockReset().mockResolvedValue({ id: 'cs_new', url: 'https://stripe.test/pay' });
  closeCheckoutSession.mockReset().mockResolvedValue(true);
});
afterEach(() => vi.unstubAllEnvs());

describe('checkout WhatsApp verification', () => {
  const phone = () => `+9715000000${String(ip).padStart(2, '0')}`;
  const send = async (body: unknown = { phone: phone() }) => (await import('@/app/api/orders/phone/route')).POST(request('/api/orders/phone', 'POST', body));
  const verify = async (code: string) => (await import('@/app/api/orders/phone/route')).PUT(request('/api/orders/phone', 'PUT', { phone: phone(), code }));

  it('needs a signed-in client', async () => {
    signedIn = null;
    expect((await send()).status).toBe(401);
    expect((await verify('123456')).status).toBe(401);
    expect(ops).toHaveLength(0);
  });

  it('sends a code and never returns it, even outside production', async () => {
    const res = await send();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    const code = sendWhatsAppOtp.mock.calls[0][1] as string;
    expect(of('insert', otpCodes)[0].values?.otp_hash).toBe(`h:${code}`);
  });

  it('limits how often a code can be sent', async () => {
    for (let i = 0; i < 3; i++) expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429);
    expect(sendWhatsAppOtp).toHaveBeenCalledTimes(3);
  });

  it('says so in production when the code could not be sent', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    sendWhatsAppOtp.mockResolvedValue({ success: false });
    const res = await send();
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toMatch(/\d{6}/);
  });

  const stored = (extra: (op: Op) => unknown[] | undefined = () => undefined) => (op: Op) =>
    extra(op) ??
    (op.kind === 'select' && op.table === otpCodes ? [{ id: 'o1', otp_hash: 'h:424242', attempts: 0 }]
      : op.kind === 'update' && op.table === otpCodes ? [{ id: 'o1' }]
      : op.kind === 'update' && op.table === users ? [{ id: signedIn, name: 'Ann' }]
      : []);

  it('marks the number verified for the signed-in client only after the right code', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    handler = stored();
    expect((await verify('111111')).status).toBe(400);
    expect(of('update', users)).toHaveLength(0);
    expect((await verify('424242')).status).toBe(200);
    const [update] = of('update', users);
    expect(update.values).toMatchObject({ whatsapp_number: phone(), whatsapp_verified_number: phone() });
    expect(params(update)).toEqual([signedIn]);
    expect(of('insert', auditEvents)[0].values?.action).toBe('user.whatsapp_verified');
  });

  it('refuses the development code in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    handler = stored();
    expect((await verify('123456')).status).toBe(400);
  });

  it('refuses a number that belongs to another account', async () => {
    handler = stored((op) => (op.kind === 'select' && op.table === users ? [{ id: 'someone-else' }] : undefined));
    expect((await verify('424242')).status).toBe(409);
    expect(of('update', users)).toHaveLength(0);
  });

  it('stops guessing after too many wrong codes', async () => {
    handler = stored((op) => (op.kind === 'select' && op.table === otpCodes ? [{ id: 'o1', otp_hash: 'h:424242', attempts: 5 }] : undefined));
    expect((await verify('424242')).status).toBe(429);
  });
});

describe('POST /api/orders', () => {
  const quoteId = '11111111-1111-4111-8111-111111111111';
  const body = {
    quoteId,
    expectedTotalCents: 150000,
    legalName: 'Ann Lee',
    email: 'ann@example.com',
    whatsappNumber: '+971500000000',
    countryOfResidence: 'United Arab Emirates',
    businessActivity: 'Consulting for online retailers',
    inRestrictedIndustry: false,
    acceptedTerms: true,
  };
  const user = { id: '44444444-4444-4444-8444-444444444444', email: 'ann@example.com', whatsapp_number: '+971500000000', whatsapp_verified_number: '+971500000000' };
  const world = (over: { user?: object; order?: object } = {}) => (op: Op): unknown[] => {
    if (op.kind === 'select' && op.table === quotes) return [{ id: quoteId, jurisdiction: 'hong-kong', package_key: 'self_ubo', addons: [], user_id: null, order_id: over.order ? 'o1' : null, expires_at: new Date(Date.now() + 60_000) }];
    if (op.kind === 'select' && op.table === users) return [{ ...user, ...over.user }];
    if (op.kind === 'select' && op.table === orders) return over.order ? [over.order] : [];
    if (op.table === companies) return [{ id: 'c1', company_name: 'Ann Lee (name to be confirmed)' }];
    if (op.table === orders) return [{ id: 'o1' }];
    if (op.table === userConsents) return [{}];
    return [];
  };
  const post = async (input: unknown = body) => (await import('@/app/api/orders/route')).POST(request('/api/orders', 'POST', input) as never);

  it.each([
    ['never verified', { whatsapp_verified_number: null }],
    ['verified a different number', { whatsapp_verified_number: '+971511111111' }],
    ['changed their number since verifying', { whatsapp_number: '+971511111111' }],
  ])('refuses a client who %s', async (_label, over) => {
    handler = world({ user: over });
    const res = await post();
    expect(res.status).toBe(403);
    expect((await res.json()).needsPhoneVerification).toBe(true);
    expect(ops.filter((o) => o.kind !== 'select')).toHaveLength(0);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  });

  it('records both acceptances and commits them before Stripe, at the catalog price', async () => {
    handler = world();
    const res = await post({ ...body, expectedTotalCents: undefined, amount: 1 });
    expect(res.status).toBe(200);
    expect(of('insert', userConsents).map((o) => o.values?.consent_type)).toEqual(['terms_of_service', 'engagement_agreement']);
    expect(String(of('insert', userConsents)[1].values?.consent_text)).toMatch(/version .+ order o1/);
    expect(stripeLog.indexOf('commit')).toBeLessThan(stripeLog.indexOf('stripe'));
    expect(of('insert', orders)[0].values).toMatchObject({ amount_total: 150000, payment_status: 'unpaid' });
    expect((of('insert', orders)[0].values?.line_items as { timeline: string }).timeline).toBe('17 to 25 days');
    expect(createCheckoutSession.mock.calls[0][0]).toMatchObject({ amount: 150000, successUrl: expect.stringContaining('/dashboard/confirmation?order=o1') });
  });

  it('stops a restricted industry, logs it for staff and alerts them once', async () => {
    let logged = false;
    const base = world();
    handler = (op) => {
      if (op.table === auditEvents) {
        if (op.kind === 'select') return logged ? [{ id: 'e1' }] : [];
        logged = true;
      }
      return base(op);
    };
    for (let i = 0; i < 2; i++) {
      const res = await post({ ...body, inRestrictedIndustry: true });
      expect(res.status).toBe(409);
      expect((await res.json()).restricted).toBe(true);
    }
    expect(of('insert', auditEvents)[0].values).toMatchObject({ action: 'order.restricted_industry', details: { email: 'ann@example.com' } });
    expect(alertScreeners).toHaveBeenCalledTimes(1);
    expect(of('insert', orders)).toHaveLength(0);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  });

  it('records nothing and charges nothing when the terms are not accepted', async () => {
    handler = world();
    expect((await post({ ...body, acceptedTerms: false })).status).toBe(400);
    expect(ops).toHaveLength(0);
  });

  const earlier = { id: 'o1', company_id: 'c1', payment_status: 'unpaid', stripe_session_id: 'cs_old' };

  it('expires the earlier checkout before changing the order', async () => {
    handler = world({ order: earlier });
    expect((await post()).status).toBe(200);
    expect(closeCheckoutSession).toHaveBeenCalledWith('cs_old');
    expect(of('insert', orders)).toHaveLength(0);
    expect(of('update', orders)[0].values).toMatchObject({ stripe_session_id: null });
  });

  it('changes nothing if the earlier checkout was already completed', async () => {
    handler = world({ order: earlier });
    closeCheckoutSession.mockResolvedValue(false);
    expect((await post()).status).toBe(409);
    expect(ops.filter((o) => o.kind !== 'select')).toHaveLength(0);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  });
});

describe('POST /api/companies/:id/details', () => {
  const id = '22222222-2222-4222-8222-222222222222';
  const body = { companyNames: ['A Ltd', 'B Ltd', 'C Ltd'], businessActivity: 'Consulting for online retailers' };
  const company = (over: object = {}) => (op: Op): unknown[] =>
    op.kind === 'select' ? [{ id, user_id: signedIn, status: 'onboarding', stage: 'order_confirmed', ...over }] : [];
  const post = async () =>
    (await import('@/app/api/companies/[id]/details/route')).POST(request(`/api/companies/${id}/details`, 'POST', body), { params: Promise.resolve({ id }) });

  it('saves the three names for the owner and logs it', async () => {
    handler = company();
    expect((await post()).status).toBe(200);
    expect(of('update', companies)[0].values).toMatchObject({ name_options: body.companyNames, company_name: 'A Ltd' });
    expect(of('insert', auditEvents)[0].values?.action).toBe('company.details_submitted');
  });

  it.each([
    ['another client', { user_id: 'someone-else' }, 404],
    ['an unpaid draft', { status: 'lead' }, 409],
    ['an application already past name approval', { stage: 'name_approved' }, 409],
  ])('refuses %s', async (_label, over, status) => {
    handler = company(over);
    expect((await post()).status).toBe(status);
    expect(of('update', companies)).toHaveLength(0);
  });
});
