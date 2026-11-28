import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditEvents, companies, orders, users } from '@/lib/db/schema';
import { buildInvoice, ISSUER_PLACEHOLDER, renderInvoicePdf } from '@/lib/orders/invoice';
import { confirmationMessage, packageTimeline } from '@/lib/orders/confirmation';
import { stageMessage } from '@/lib/notify/events';

const ORDER_ID = '33333333-3333-4333-8333-333333333333';
const order = {
  id: ORDER_ID,
  user_id: 'owner',
  company_id: 'c1',
  payment_status: 'paid',
  amount_total: 200000,
  currency: 'usd',
  paid_at: new Date('2026-11-28T10:00:00Z'),
  created_at: new Date('2026-11-27T10:00:00Z'),
  stripe_payment_intent_id: 'pi_1',
  line_items: {
    lines: [
      { kind: 'package', key: 'self_ubo', name: 'Self as UBO', quantity: 1, unitCents: 150000, totalCents: 150000 },
      { kind: 'addon', key: 'bank_account', name: 'Bank account', quantity: 1, unitCents: 50000, totalCents: 50000, option: 'Wise' },
    ],
    details: { legalName: 'Ann Lee', countryOfResidence: 'France' },
  },
};
const client = { id: 'owner', full_name: 'Ann', email: 'ann@example.com', country_of_residence: null };

type Row = Record<string, unknown>;
let rows: Map<unknown, Row[]>;
let audits: Row[] = [];
vi.mock('@/lib/db', () => ({
  db: {
    select: () => ({ from: (t: unknown) => ({ where: () => ({ limit: async () => rows.get(t) ?? [] }) }) }),
    insert: (t: unknown) => ({ values: async (v: Row) => void (t === auditEvents && audits.push(v)) }),
  },
}));
let session: { userId: string } | null;
vi.mock('@/lib/session', () => ({ getServerSession: async () => session }));
let staff: { userId: string; name: string; dbRole: string; role: string } | null;
vi.mock('@/lib/staff/session', () => ({ requireStaff: async () => staff }));

beforeEach(() => {
  rows = new Map<unknown, Row[]>([[orders, [order]], [users, [client]], [companies, [{ assigned_to: 'va1' }]]]);
  audits = [];
  session = { userId: 'owner' };
  staff = null;
});
afterEach(() => vi.unstubAllEnvs());

describe('buildInvoice', () => {
  it('itemises what was bought and uses the name given at checkout', () => {
    const invoice = buildInvoice(order, client);
    expect(invoice.number).toBe('INV-20261128-33333333');
    expect(invoice.lines.map((l) => l.description)).toEqual(['Self as UBO', 'Bank account (Wise)']);
    expect(invoice.total).toBe('USD 2,000');
    expect(invoice.billTo).toEqual(['Ann Lee', 'ann@example.com', 'France']);
  });
  it('shows a marked placeholder until the owner supplies the legal details, and invents no tax number', () => {
    vi.stubEnv('INVOICE_ISSUER_NAME', '');
    vi.stubEnv('INVOICE_ISSUER_TAX_ID', '');
    const { issuer } = buildInvoice(order, client);
    expect(issuer).toEqual(['GCC Startup', ISSUER_PLACEHOLDER]);
  });
  it('prints the configured issuer', () => {
    vi.stubEnv('INVOICE_ISSUER_NAME', 'Example Ltd');
    vi.stubEnv('INVOICE_ISSUER_ADDRESS', '1 Road | City');
    vi.stubEnv('INVOICE_ISSUER_TAX_ID', 'T-1');
    expect(buildInvoice(order, client).issuer).toEqual(['Example Ltd', '1 Road', 'City', 'Tax number: T-1']);
  });
  it('never shows lines that do not add up to the amount charged', () => {
    const invoice = buildInvoice({ ...order, amount_total: 999 }, client);
    expect(invoice.lines).toEqual([{ description: 'Order', quantity: 1, unit: 'USD 9.99', total: 'USD 9.99' }]);
  });
  it('renders a PDF', async () => {
    const pdf = await renderInvoicePdf(buildInvoice(order, client));
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  }, 20_000);
});

describe('GET /api/orders/:id/invoice', () => {
  const get = async (id = ORDER_ID) =>
    (await import('@/app/api/orders/[id]/invoice/route')).GET(new Request('http://localhost'), { params: Promise.resolve({ id }) });
  const asStaff = (userId: string, dbRole: string) => {
    session = { userId };
    staff = { userId, name: 'Staff', dbRole, role: dbRole };
  };

  it('gives the owner a private PDF and logs the download', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(audits[0]).toMatchObject({ action: 'invoice.downloaded', actor_id: 'owner', entity_id: ORDER_ID });
  }, 20_000);

  it('needs a session', async () => {
    session = null;
    expect((await get()).status).toBe(401);
  });

  it('hides it from another client', async () => {
    session = { userId: 'stranger' };
    expect((await get()).status).toBe(404);
    expect(audits).toHaveLength(0);
  });

  it.each([
    ['va1', 'incorporation_va', 200],
    ['boss', 'super_admin', 200],
    ['va2', 'incorporation_va', 404],
    ['mk', 'marketing_va', 404],
  ])('staff %s (%s) gets %s', async (userId, role, status) => {
    asStaff(userId, role);
    expect((await get()).status).toBe(status);
  }, 20_000);

  it('has no invoice for an unpaid order', async () => {
    rows.set(orders, [{ ...order, payment_status: 'unpaid' }]);
    expect((await get()).status).toBe(409);
  });

  it('treats a malformed id as not found', async () => {
    expect((await get('1')).status).toBe(404);
  });
});

describe('confirmation', () => {
  it('tells the client the next steps and the recorded timeline, without promising an outcome', () => {
    const timeline = packageTimeline({ timeline_min_days: 17, timeline_max_days: 25, timeline_note: 'After documents are accepted.' });
    const text = confirmationMessage('Acme', timeline);
    expect(text).toContain('three company name options');
    expect(text).toContain('17 to 25 days (After documents are accepted)');
    expect(text).not.toMatch(/guarantee/i);
    expect(stageMessage('order_confirmed', { id: 'c1', name: 'Acme' }, new Date(), timeline)?.message).toBe(text);
  });
  it('says the timeline will be confirmed when none is recorded', () => {
    expect(confirmationMessage('Acme', null)).toContain('we will confirm it');
  });
});
