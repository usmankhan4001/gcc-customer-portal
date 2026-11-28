import { createHmac } from 'crypto';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { companies, notifications, orders, users } from '@/lib/db/schema';
import { extractKYCReference } from '@/lib/kyc-reference';

// Recording drizzle-style stub. Every query is logged in `ops`; `handler` decides what it returns.
type Op = { kind: string; table?: unknown; values?: Record<string, unknown>; where?: unknown; inTx?: boolean };
let ops: Op[] = [];
let handler: (op: Op) => unknown[] = () => [];

function chain(kind: string, table?: unknown, inTx?: boolean) {
  const op: Op = { kind, table, inTx };
  const c: Record<string, unknown> = {};
  c.from = (t: unknown) => ((op.table = t), c);
  c.values = (v: Record<string, unknown>) => ((op.values = v), c);
  c.set = (v: Record<string, unknown>) => ((op.values = v), c);
  c.where = (w: unknown) => ((op.where = w), c);
  for (const m of ['orderBy', 'limit', 'returning']) c[m] = () => c;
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

const builders = (inTx?: boolean) => ({
  select: () => chain('select', undefined, inTx),
  insert: (t: unknown) => chain('insert', t, inTx),
  update: (t: unknown) => chain('update', t, inTx),
});
vi.mock('@/lib/db', () => ({
  db: {
    select: () => builders().select(),
    insert: (t: unknown) => builders().insert(t),
    update: (t: unknown) => builders().update(t),
    transaction: async (fn: (tx: unknown) => unknown) => fn(builders(true)),
  },
}));
vi.mock('stripe', () => ({
  default: class {
    webhooks = { constructEvent: (body: string) => JSON.parse(body) };
  },
}));
const sendWhatsAppMessage = vi.fn();
const sendPushToUser = vi.fn();
vi.mock('@/lib/whatsapp', () => ({ sendWhatsAppMessage: (...a: unknown[]) => sendWhatsAppMessage(...a) }));
vi.mock('@/lib/push', () => ({ sendPushToUser: (...a: unknown[]) => sendPushToUser(...a) }));
vi.mock('@/lib/posthog-server', () => ({ captureServerEvent: vi.fn() }));

const dialect = new PgDialect();
const render = (op?: Op) => dialect.sqlToQuery(op!.where as never);
const only = (kind: string, table: unknown) => ops.filter((o) => o.kind === kind && o.table === table);

beforeEach(() => {
  ops = [];
  handler = () => [];
  sendWhatsAppMessage.mockReset();
  sendPushToUser.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

// ---------------------------------------------------------------------------
describe('Stripe webhook', () => {
  const event = {
    id: 'evt_1',
    type: 'checkout.session.completed',
    data: { object: { id: 'cs_1', payment_intent: 'pi_1', metadata: { order_id: 'o1', company_id: 'c1' } } },
  };
  const post = async () => {
    const { POST } = await import('@/app/api/webhooks/stripe/route');
    const req = new Request('http://localhost/api/webhooks/stripe', {
      method: 'POST',
      body: JSON.stringify(event),
      headers: { 'Stripe-Signature': 'sig' },
    });
    return POST(req as never);
  };

  it('a replay for an already-paid order changes nothing and notifies nobody', async () => {
    const res = await post(); // the conditional order update matches no row
    expect(res.status).toBe(200);
    expect(only('update', companies)).toHaveLength(0);
    expect(only('insert', notifications)).toHaveLength(0);
    expect(sendWhatsAppMessage).not.toHaveBeenCalled();
    expect(sendPushToUser).not.toHaveBeenCalled();
    const { sql, params } = render(only('update', orders)[0]);
    expect(sql).toContain('"payment_status" in');
    expect(params).not.toContain('paid');
    expect(params).not.toContain('refunded');
  });

  it('on first payment updates in one transaction, moves only a lead company, and notifies once', async () => {
    handler = (op) => {
      if (op.kind === 'update' && op.table === orders) return [{ id: 'o1', amount_total: 10000 }];
      if (op.kind === 'select' && op.table === companies) return [{ id: 'c1', user_id: 'u1', company_name: 'Acme', jurisdiction: 'uae' }];
      if (op.kind === 'select' && op.table === users) return [{ id: 'u1', whatsapp_number: '+971500000000', full_name: 'Ann' }];
      return [];
    };
    expect((await post()).status).toBe(200);
    const [orderUpdate] = only('update', orders);
    const [companyUpdate] = only('update', companies);
    expect(orderUpdate.inTx && companyUpdate.inTx).toBe(true);
    expect(companyUpdate.values?.status).toBe('onboarding');
    expect(render(companyUpdate).params).toContain('lead'); // never move a case backwards
    expect(sendWhatsAppMessage).toHaveBeenCalledTimes(1);
    expect(only('insert', notifications)).toHaveLength(1);
  });

  it('returns 500 when the database fails, so Stripe retries', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    handler = () => {
      throw new Error('db down');
    };
    expect((await post()).status).toBe(500);
    expect(sendWhatsAppMessage).not.toHaveBeenCalled();
    quiet.mockRestore();
  });
});

// ---------------------------------------------------------------------------
describe('WhatsApp webhook', () => {
  const SECRET = 'app-secret';
  const body = (text: string) =>
    JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id: 'e', changes: [{ field: 'messages', value: { messages: [{ from: '971500000000', id: 'wamid.1', timestamp: '1', type: 'text', text: { body: text } }] } }] }],
    });
  const post = async (payload: string, signature?: string) => {
    const { POST } = await import('@/app/api/webhooks/whatsapp/route');
    const headers: Record<string, string> = {};
    if (signature) headers['X-Hub-Signature-256'] = signature;
    return POST(new Request('http://localhost/api/webhooks/whatsapp', { method: 'POST', body: payload, headers }) as never);
  };
  const signed = (text: string) => {
    const payload = body(text);
    return post(payload, `sha256=${createHmac('sha256', SECRET).update(payload).digest('hex')}`);
  };
  // `used`: this reference is already on one of the user's companies. `advances`: the conditional update wins.
  const dbRows = ({ used = false, advances = true } = {}) => (op: Op) => {
    if (op.kind === 'select' && op.table === users) return [{ id: 'u1' }];
    if (op.kind === 'select' && op.table === companies) {
      if (render(op).sql.includes('official_kyc_reference')) return used ? [{ id: 'c0' }] : [];
      return [{ id: 'c1', company_name: 'Acme' }];
    }
    if (op.kind === 'update' && op.table === companies) return advances ? [{ id: 'c1' }] : [];
    return [];
  };

  it('rejects in production when the app secret is not configured', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('WHATSAPP_APP_SECRET', '');
    expect((await post(body('KYC-AB12CD34'))).status).toBe(401);
    expect(ops).toHaveLength(0);
  });

  it('rejects a missing or invalid signature', async () => {
    vi.stubEnv('WHATSAPP_APP_SECRET', SECRET);
    expect((await post(body('KYC-AB12CD34'))).status).toBe(401);
    expect((await post(body('KYC-AB12CD34'), 'sha256=deadbeef')).status).toBe(401);
    expect(ops).toHaveLength(0);
  });

  it('advances KYC once from a valid signed message', async () => {
    vi.stubEnv('WHATSAPP_APP_SECRET', SECRET);
    handler = dbRows();
    expect((await signed('KYC-AB12CD34')).status).toBe(200);
    const [upd] = only('update', companies);
    expect(upd.values).toMatchObject({ official_kyc_reference: 'AB12CD34', status: 'filing_in_progress' });
    expect(render(upd).params).toContain('official_kyc_pending');
    expect(only('insert', notifications)).toHaveLength(1);
  });

  it('does not let a redelivered reference advance a second company', async () => {
    vi.stubEnv('WHATSAPP_APP_SECRET', SECRET);
    handler = dbRows({ used: true });
    expect((await signed('KYC-AB12CD34')).status).toBe(200);
    expect(only('update', companies)).toHaveLength(0);
    expect(only('insert', notifications)).toHaveLength(0);
  });

  it('does not notify when a concurrent delivery already advanced the company', async () => {
    vi.stubEnv('WHATSAPP_APP_SECRET', SECRET);
    handler = dbRows({ advances: false });
    expect((await signed('KYC-AB12CD34')).status).toBe(200);
    expect(only('insert', notifications)).toHaveLength(0);
    expect(sendPushToUser).not.toHaveBeenCalled();
  });

  it('does not treat ordinary text as a KYC reference', async () => {
    vi.stubEnv('WHATSAPP_APP_SECRET', SECRET);
    handler = dbRows();
    expect((await signed('KYC verification is complete')).status).toBe(200);
    expect(ops).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
describe('extractKYCReference', () => {
  it.each([
    ['KYC-AB12CD34', 'AB12CD34'],
    ['kyc 123456', '123456'],
    ['My KYC: REF2026XY done', 'REF2026XY'],
    ['KYC#ABC123', 'ABC123'],
  ])('matches %s', (text, ref) => expect(extractKYCReference(text)).toBe(ref));

  it.each(['KYC verification', 'kyc completed', 'KYC', 'hello', 'KYC-ABC', 'KYC-ABCDEFGH'])(
    'does not match %s',
    (text) => expect(extractKYCReference(text)).toBeNull()
  );
});
