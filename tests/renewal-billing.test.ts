/** Renewal payments and the failed, expired and refunded payment events (spec 024). No database, no Stripe. */
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditEvents, companies, notifications, orders, processedWebhookEvents, renewals, tasks, users } from '@/lib/db/schema';
import { nextDueDate } from '@/lib/billing/renewal';
import { buildPayNowUrl } from '@/lib/dashboard/pay-now';
import { parseRenewalFee } from '@/lib/staff/requests';

// Drizzle-style stub: every query is logged in `ops`; `handler` decides what it returns.
type Op = { kind: string; table?: unknown; values?: Record<string, unknown>; where?: unknown };
let ops: Op[] = [];
let rolledBack = false;
let handler: (op: Op) => unknown[] = () => [];

function chain(kind: string, table?: unknown) {
  const op: Op = { kind, table };
  const c: Record<string, unknown> = {};
  c.from = (t: unknown) => ((op.table = t), c);
  c.values = (v: Record<string, unknown>) => ((op.values = v), c);
  c.set = (v: Record<string, unknown>) => ((op.values = v), c);
  c.where = (w: unknown) => ((op.where = w), c);
  for (const m of ['innerJoin', 'leftJoin', 'groupBy', 'orderBy', 'limit', 'for', 'returning', 'onConflictDoNothing']) c[m] = () => c;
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

vi.mock('@/lib/db', () => {
  const db = {
    select: () => chain('select'),
    insert: (t: unknown) => chain('insert', t),
    update: (t: unknown) => chain('update', t),
    delete: (t: unknown) => chain('delete', t),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      try {
        return await fn(db);
      } catch (e) {
        rolledBack = true;
        throw e;
      }
    },
  };
  return { db };
});
vi.mock('stripe', () => ({
  default: class {
    webhooks = {
      constructEvent: (body: string, signature: string) => {
        if (signature !== 'sig') throw new Error('bad signature');
        return JSON.parse(body);
      },
    };
  },
}));
const createCheckoutSession = vi.fn();
const closeCheckoutSession = vi.fn();
vi.mock('@/lib/stripe', () => ({
  createCheckoutSession: (...a: unknown[]) => createCheckoutSession(...a),
  closeCheckoutSession: (...a: unknown[]) => closeCheckoutSession(...a),
}));
const sendUpdateEmail = vi.fn();
vi.mock('@/lib/email', () => ({ sendUpdateEmail: (...a: unknown[]) => sendUpdateEmail(...a) }));
vi.mock('@/lib/whatsapp', () => ({ sendWhatsAppMessage: vi.fn() }));
vi.mock('@/lib/push', () => ({ sendPushToUser: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/posthog-server', () => ({ captureServerEvent: vi.fn() }));
let signedIn: string | null = 'u1';
vi.mock('@/lib/session', () => ({ getServerSession: async () => (signedIn ? { userId: signedIn, role: 'client', email: '' } : null) }));
const requireStaff = vi.fn();
vi.mock('@/lib/staff/session', () => ({ requireStaff: () => requireStaff() }));

const ID = '11111111-1111-4111-8111-111111111111';
const dialect = new PgDialect();
const params = (op: Op) => dialect.sqlToQuery(op.where as never).params;
const of = (kind: string, table: unknown) => ops.filter((o) => o.kind === kind && o.table === table);
const audited = () => of('insert', auditEvents).map((o) => o.values!.action);
const writes = () => ops.filter((o) => o.kind !== 'select');

const renewal = (over: Record<string, unknown> = {}) => ({
  id: ID,
  company_id: 'c1',
  renewal_year: 2027,
  renewal_type: 'annual_return',
  due_date: new Date('2027-03-01T00:00:00Z'),
  status: 'upcoming',
  fee_cents: 45000,
  order_id: null,
  ...over,
});
const company = (over: Record<string, unknown> = {}) => ({
  id: 'c1',
  user_id: 'u1',
  company_name: 'Acme',
  status: 'active',
  stage: 'documents_delivered',
  assigned_to: null,
  ...over,
});
const order = (over: Record<string, unknown> = {}) => ({
  id: 'o1',
  user_id: 'u1',
  company_id: 'c1',
  order_type: 'renewal',
  amount_total: 45000,
  currency: 'usd',
  payment_status: 'unpaid',
  stripe_session_id: 'cs_old',
  stripe_payment_intent_id: null,
  ...over,
});
const people = [{ id: 'u1', email: 'client@example.test', whatsapp_number: '+10000000000', email_alerts_enabled: true, whatsapp_alerts_enabled: true }];

beforeEach(() => {
  ops = [];
  rolledBack = false;
  handler = () => [];
  signedIn = 'u1';
  createCheckoutSession.mockReset().mockResolvedValue({ id: 'cs_new', url: 'https://stripe.test/pay' });
  closeCheckoutSession.mockReset().mockResolvedValue(true);
  sendUpdateEmail.mockReset().mockResolvedValue(true);
  requireStaff.mockReset();
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_unit');
});
afterEach(() => vi.unstubAllEnvs());

// ---------------------------------------------------------------------------
describe('POST /api/renewals/:id/pay', () => {
  const pay = async (body?: unknown) => {
    const { POST } = await import('@/app/api/renewals/[id]/pay/route');
    const req = new Request('http://localhost', { method: 'POST', body: body ? JSON.stringify(body) : undefined });
    return POST(req as never, { params: Promise.resolve({ id: ID }) });
  };
  /** The company lookup answers only for its owner, as the real WHERE clause does. */
  const world = (over: { renewal?: object; company?: object; order?: object; accountStatus?: string } = {}) => {
    handler = (op) => {
      if (op.kind === 'select' && op.table === renewals) return [renewal(over.renewal as never)];
      if (op.kind === 'select' && op.table === companies) {
        return params(op).includes('u1') ? [{ company: company(over.company as never), email: 'client@example.test', accountStatus: over.accountStatus ?? 'active' }] : [];
      }
      if (op.kind === 'select' && op.table === orders) return over.order ? [order(over.order as never)] : [];
      if (op.table === orders) return [order({ id: op.kind === 'insert' ? 'o_new' : 'o1' })];
      return [];
    };
  };

  it('needs a signed-in client', async () => {
    signedIn = null;
    expect((await pay()).status).toBe(401);
    expect(ops).toHaveLength(0);
  });

  it("cannot pay, or learn about, another client's renewal", async () => {
    world();
    signedIn = 'u2';
    const res = await pay();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not found' });
    expect(writes()).toHaveLength(0);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  });

  it('charges the fee on the renewal, whatever the browser sends, and records the invoice', async () => {
    world();
    const res = await pay({ amount: 1, fee_cents: 1 });
    expect(await res.json()).toEqual({ url: 'https://stripe.test/pay' });
    expect(of('insert', orders)[0].values).toMatchObject({ order_type: 'renewal', amount_total: 45000, currency: 'usd', user_id: 'u1', company_id: 'c1', payment_status: 'unpaid' });
    expect(createCheckoutSession.mock.calls[0][0]).toMatchObject({ orderId: 'o_new', companyId: 'c1', amount: 45000, lines: [{ unitAmount: 45000, quantity: 1 }] });
    expect(of('update', renewals)[0].values).toEqual({ status: 'invoiced', order_id: 'o_new' });
    expect(of('update', orders).at(-1)!.values).toEqual({ stripe_session_id: 'cs_new' });
    expect(audited()).toEqual(['renewal.checkout_started']);
  });

  it.each([
    ['no fee set', { renewal: { fee_cents: null } }, 409],
    ['already paid', { renewal: { status: 'paid' } }, 409],
    ['already renewed', { renewal: { status: 'renewed' } }, 409],
    ['cancelled company', { company: { stage: 'cancelled' } }, 409],
    ['unpaid application', { company: { status: 'lead' } }, 409],
    ['disabled account', { accountStatus: 'disabled' }, 404],
    ['money already received', { renewal: { order_id: 'o1' }, order: { payment_status: 'paid' } }, 409],
  ])('offers no payment: %s', async (_name, over, status) => {
    world(over);
    expect((await pay()).status).toBe(status);
    expect(createCheckoutSession).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(0);
  });

  it('closes the earlier checkout and reuses its order, so only one can be paid', async () => {
    world({ renewal: { status: 'invoiced', order_id: 'o1' }, order: {} });
    expect((await pay()).status).toBe(200);
    expect(closeCheckoutSession).toHaveBeenCalledWith('cs_old');
    expect(of('insert', orders)).toHaveLength(0);
    expect(of('update', orders)[0].values).toEqual({ stripe_session_id: null });
  });

  it('changes nothing while an earlier payment is being confirmed', async () => {
    world({ renewal: { status: 'invoiced', order_id: 'o1' }, order: {} });
    closeCheckoutSession.mockResolvedValue(false);
    expect((await pay()).status).toBe(409);
    expect(rolledBack).toBe(true);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  });

  it.each(['failed', 'refunded'])('can be paid again after a %s order without touching the dead checkout', async (payment_status) => {
    world({ renewal: { order_id: 'o1' }, order: { payment_status } });
    expect((await pay()).status).toBe(200);
    expect(closeCheckoutSession).not.toHaveBeenCalled();
    // A refunded invoice is kept; a failed one is reused.
    expect(of('insert', orders)).toHaveLength(payment_status === 'refunded' ? 1 : 0);
  });

  it('says so when Stripe is not set up, and when Stripe fails', async () => {
    world();
    vi.stubEnv('STRIPE_SECRET_KEY', '');
    expect((await pay()).status).toBe(503);
    expect(ops).toHaveLength(0);
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_unit');
    createCheckoutSession.mockRejectedValue(new Error('stripe down'));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await pay();
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain('Nothing was charged');
    expect(rolledBack).toBe(true);
    quiet.mockRestore();
  });
});

// ---------------------------------------------------------------------------
describe('Stripe webhook: renewal, failed and refunded payments', () => {
  const send = async (type: string, object: Record<string, unknown>, signature = 'sig') => {
    const { POST } = await import('@/app/api/webhooks/stripe/route');
    const req = new Request('http://localhost/api/webhooks/stripe', {
      method: 'POST',
      body: JSON.stringify({ id: `evt_${type}`, type, data: { object } }),
      headers: { 'Stripe-Signature': signature },
    });
    return POST(req as never);
  };
  const session = (over: object = {}) => ({ id: 'cs_old', payment_intent: 'pi_1', payment_status: 'paid', metadata: { order_id: 'o1', company_id: 'c1' }, ...over });
  const charge = (over: object = {}) => ({ id: 'ch_1', payment_intent: 'pi_1', refunded: true, amount_refunded: 45000, currency: 'usd', metadata: { order_id: 'o1' }, ...over });

  let keys: Set<string>;
  /** `current` is the order row; `matches` false means the guarded UPDATE finds no row. */
  const world = (over: { current?: object; matches?: boolean; renewalRow?: object | null; nextExists?: boolean; companyRow?: object } = {}) => {
    keys = new Set();
    handler = (op) => {
      if (op.table === processedWebhookEvents) return [{ id: 'claimed' }];
      if (op.table === orders) return op.kind === 'select' || over.matches !== false ? [order(over.current as never)] : [];
      if (op.table === renewals && op.kind === 'select') {
        // The lookup by order id comes first; the second asks whether next year's row exists.
        if (params(op).includes('o1')) return over.renewalRow === null ? [] : [renewal({ status: 'invoiced', order_id: 'o1', ...over.renewalRow })];
        return over.nextExists ? [{ id: 'r2' }] : [];
      }
      if (op.table === companies) return [company(over.companyRow as never)];
      if (op.table === users) return people;
      if (op.kind === 'insert' && (op.table === tasks || op.table === notifications)) {
        const key = String(op.values!.dedupe_key);
        if (keys.has(key)) return [];
        keys.add(key);
        return [{ id: key }];
      }
      return [];
    };
  };
  const task = () => of('insert', tasks)[0]?.values;

  it('refuses an unsigned event', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await send('charge.refunded', charge(), 'forged')).status).toBe(400);
    expect(ops).toHaveLength(0);
    quiet.mockRestore();
  });

  it('marks the renewal paid, creates next year with no fee, and tells the client once', async () => {
    world();
    expect((await send('checkout.session.completed', session())).status).toBe(200);
    expect(of('update', renewals)[0].values).toEqual({ status: 'paid' });
    expect(of('insert', renewals)[0].values).toEqual({ company_id: 'c1', renewal_type: 'annual_return', renewal_year: 2028, due_date: new Date('2028-03-01T00:00:00Z') });
    expect(of('update', companies)).toHaveLength(0); // the application is not touched
    expect(audited()).toEqual(['order.paid', 'renewal.paid']);
    expect(sendUpdateEmail).toHaveBeenCalledTimes(1);
    expect(sendUpdateEmail.mock.calls[0][1]).toBe('Renewal payment received');
    expect(task()).toBeUndefined();
  });

  it('does nothing when the order is already paid', async () => {
    world({ matches: false });
    await send('checkout.session.completed', session());
    expect(of('update', renewals)).toHaveLength(0);
    expect(of('insert', renewals)).toHaveLength(0);
    expect(sendUpdateEmail).not.toHaveBeenCalled();
  });

  it('does not create next year twice', async () => {
    world({ nextExists: true });
    await send('checkout.session.completed', session());
    expect(of('update', renewals)).toHaveLength(1);
    expect(of('insert', renewals)).toHaveLength(0);
  });

  it.each([
    ['renewal already closed', { renewalRow: { status: 'renewed' } }],
    ['no renewal for the order', { renewalRow: null }],
    ['company cancelled', { companyRow: { stage: 'cancelled' } }],
  ])('alerts staff and moves nothing: %s', async (_name, over) => {
    world(over);
    await send('checkout.session.completed', session());
    expect(of('update', renewals)).toHaveLength(0);
    expect(of('insert', renewals)).toHaveLength(0);
    expect(task()).toMatchObject({ dedupe_key: 'billing:unexpected:o1', company_id: 'c1' });
  });

  it('waits for a delayed payment, then settles it', async () => {
    world();
    await send('checkout.session.completed', session({ payment_status: 'unpaid' }));
    expect(of('update', orders)[0].values).toEqual({ payment_status: 'processing' });
    expect(of('update', renewals)).toHaveLength(0);
    await send('checkout.session.async_payment_succeeded', session());
    expect(of('update', renewals)[0].values).toEqual({ status: 'paid' });
  });

  it.each([
    ['checkout.session.expired', 'billing:checkout:cs_old', 'Renewal checkout expired unpaid'],
    ['checkout.session.async_payment_failed', 'billing:checkout:cs_old', 'Renewal payment failed'],
  ])('%s: the renewal stays open and staff are alerted once', async (type, key, title) => {
    world();
    handler = ((inner) => (op: Op) => (op.kind === 'select' && op.table === users ? [{ email: 'ops@example.test' }] : inner(op)))(handler);
    await send(type, session());
    await send(type, session());
    expect(of('update', renewals)).toHaveLength(0);
    expect(of('insert', tasks)[0].values).toMatchObject({ title, dedupe_key: key });
    expect(sendUpdateEmail).toHaveBeenCalledTimes(1);
    expect(sendUpdateEmail.mock.calls[0]).toEqual(['ops@example.test', title, expect.not.stringContaining('Acme'), '/admin/companies/c1?tab=renewals']);
    const guard = params(of('update', orders)[0]);
    expect(guard).toEqual(expect.arrayContaining(['paid', 'refunded', 'cs_old'])); // never backwards, current checkout only
  });

  it('a failure event that arrives after payment or refund changes nothing', async () => {
    world({ matches: false });
    await send('checkout.session.expired', session());
    for (const payment_status of ['paid', 'refunded']) {
      world({ current: { payment_status }, matches: false });
      await send('payment_intent.payment_failed', { id: 'pi_1', metadata: { order_id: 'o1' } });
    }
    expect(of('insert', tasks)).toHaveLength(0);
    expect(audited()).toHaveLength(0);
  });

  it('a declined card alerts staff and leaves the order payable', async () => {
    world();
    await send('payment_intent.payment_failed', { id: 'pi_1', metadata: { order_id: 'o1' }, last_payment_error: { message: 'Your card was declined.' } });
    expect(of('update', orders)).toHaveLength(0);
    expect(of('update', renewals)).toHaveLength(0);
    expect(task()).toMatchObject({ title: 'Renewal card payment declined', dedupe_key: 'billing:declined:pi_1' });
    expect(task()!.notes).toContain('Your card was declined.');
  });

  it('an abandoned formation checkout is recorded without a staff task', async () => {
    world({ current: { order_type: 'new_formation' } });
    await send('checkout.session.expired', session());
    expect(audited()).toEqual(['order.payment_failed']);
    expect(of('insert', tasks)).toHaveLength(0);
  });

  it.each(['new_formation', 'renewal'])('a full refund of a %s order marks only the order refunded', async (order_type) => {
    world({ current: { order_type, payment_status: 'paid', stripe_payment_intent_id: 'pi_1' } });
    expect((await send('charge.refunded', charge())).status).toBe(200);
    const [update] = of('update', orders);
    expect(update.values).toEqual({ payment_status: 'refunded', stripe_payment_intent_id: 'pi_1' });
    expect(params(update)).toContain('refunded'); // once
    expect(of('update', companies)).toHaveLength(0);
    expect(of('update', renewals)).toHaveLength(0);
    expect(audited()).toEqual(['order.refunded']);
    expect(task()).toMatchObject({ dedupe_key: 'billing:refunded:o1' });
  });

  it('a repeated refund adds nothing', async () => {
    world({ current: { payment_status: 'refunded', stripe_payment_intent_id: 'pi_1' }, matches: false });
    await send('charge.refunded', charge());
    expect(audited()).toHaveLength(0);
    expect(of('insert', tasks)).toHaveLength(0);
  });

  it.each([
    ['partial refund', { refunded: false, amount_refunded: 100 }, 'Partial refund'],
    ['refund of a second payment', { payment_intent: 'pi_other' }, 'Refund on a second payment for an order'],
  ])('%s leaves the order paid and asks staff', async (_name, over, title) => {
    world({ current: { payment_status: 'paid', stripe_payment_intent_id: 'pi_1' } });
    await send('charge.refunded', charge(over));
    expect(of('update', orders)).toHaveLength(0);
    expect(task()).toMatchObject({ title });
    expect(audited()).toEqual(['order.refund_noted']);
  });

  it('releases the claim when handling a refund fails, so Stripe retries', async () => {
    handler = (op) => {
      if (op.table === processedWebhookEvents) return [{ id: 'claimed' }];
      throw new Error('db down');
    };
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await send('charge.refunded', charge())).status).toBe(500);
    expect(of('delete', processedWebhookEvents)).toHaveLength(1);
    quiet.mockRestore();
  });
});

// ---------------------------------------------------------------------------
describe('staff: renewal fee', () => {
  const signIn = (dbRole: string) => requireStaff.mockResolvedValue({ userId: 's1', dbRole, name: 'S', role: dbRole });
  const body = (b: unknown) => new Request('http://localhost', { method: 'PATCH', body: JSON.stringify(b) }) as never;
  const ctx = { params: Promise.resolve({ id: ID }) };
  const change = async (b: unknown) => (await import('@/app/api/admin/renewals/[id]/route')).PATCH(body(b), ctx);
  const add = async (b: unknown) => (await import('@/app/api/admin/companies/[id]/renewals/route')).POST(body(b), ctx);
  const world = (row: object = {}) => {
    handler = (op) => {
      if (op.kind !== 'select') return [];
      if (op.table === renewals) return params(op).includes('annual_return') ? [] : [renewal(row as never)];
      if (op.table === companies) return [{ company: company(), accountStatus: 'active' }];
      if (op.table === orders) return [order()];
      return [];
    };
  };
  const soon = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);

  it('only a Super Admin sets a price', async () => {
    world();
    signIn('operations');
    expect((await change({ fee: '450' })).status).toBe(403);
    expect((await add({ type: 'annual_return', dueDate: soon, fee: '450' })).status).toBe(403);
    expect(writes()).toHaveLength(0);
    // Operations still records a renewal without one.
    expect((await add({ type: 'annual_return', dueDate: soon, fee: '' })).status).toBe(200);
    expect(of('insert', renewals)[0].values).toMatchObject({ fee_cents: null });
  });

  it('stores dollars as cents, and an empty value clears the fee', async () => {
    world();
    signIn('super_admin');
    expect((await change({ fee: '450.50' })).status).toBe(200);
    expect((await change({ fee: '' })).status).toBe(200);
    expect(of('update', renewals).map((o) => o.values)).toEqual([{ fee_cents: 45050 }, { fee_cents: null }]);
    expect((await change({ fee: '450', status: 'paid' })).status).toBe(400);
    expect((await add({ type: 'annual_return', dueDate: soon, fee: '450' })).status).toBe(200);
    expect(of('insert', renewals)[0].values).toMatchObject({ fee_cents: 45000 });
  });

  it('refuses a fee on a closed renewal', async () => {
    world({ status: 'paid' });
    signIn('super_admin');
    expect((await change({ fee: '450' })).status).toBe(409);
    expect(of('update', renewals)).toHaveLength(0);
  });

  it.each([{ fee: '600' }, { status: 'paid' }])('closes the open checkout before %o', async (b) => {
    world({ order_id: 'o1', status: 'invoiced' });
    signIn('super_admin');
    expect((await change(b)).status).toBe(200);
    expect(closeCheckoutSession).toHaveBeenCalledWith('cs_old');
  });

  it('changes nothing when the checkout cannot be closed', async () => {
    world({ order_id: 'o1', status: 'invoiced' });
    signIn('super_admin');
    closeCheckoutSession.mockResolvedValueOnce(false);
    expect((await change({ fee: '600' })).status).toBe(409);
    closeCheckoutSession.mockRejectedValueOnce(new Error('stripe down'));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await change({ status: 'renewed' })).status).toBe(502);
    expect(of('update', renewals)).toHaveLength(0);
    expect(rolledBack).toBe(true);
    quiet.mockRestore();
  });

  it.each(['0', '0.49', '-5', 'abc', '$'])('rejects the fee %s', (v) => expect(parseRenewalFee(v).ok).toBe(false));
});

// ---------------------------------------------------------------------------
it('puts the next renewal one year on, clamping 29 February', () => {
  expect(nextDueDate(new Date('2027-03-01T00:00:00Z')).toISOString()).toBe('2028-03-01T00:00:00.000Z');
  expect(nextDueDate(new Date('2028-02-29T00:00:00Z')).toISOString()).toBe('2029-02-28T00:00:00.000Z');
  expect(nextDueDate(new Date('2027-12-31T00:00:00Z')).toISOString()).toBe('2028-12-31T00:00:00.000Z');
});

it('never sends a renewal order to the company formation checkout', () => {
  expect(buildPayNowUrl({ id: 'o1', company_id: 'c1', order_type: 'renewal' }, { id: 'c1', jurisdiction: 'uae' })).toBe('/dashboard?company=c1#renewal-payments');
});

it('puts the order on the payment too, so declines and refunds can be traced', async () => {
  const create = vi.fn().mockResolvedValue({ id: 'cs' });
  vi.resetModules();
  vi.doMock('stripe', () => ({ default: class { checkout = { sessions: { create } }; } }));
  const real = await vi.importActual<typeof import('@/lib/stripe')>('@/lib/stripe');
  await real.createCheckoutSession({ orderId: 'o1', companyId: 'c1', amount: 100, currency: 'usd', customerEmail: '', companyName: 'Acme', successUrl: 's', cancelUrl: 'c' });
  expect(create.mock.calls[0][0].payment_intent_data).toEqual({ metadata: { order_id: 'o1', company_id: 'c1' } });
  expect(create.mock.calls[0][0].customer_email).toBeUndefined();
});
