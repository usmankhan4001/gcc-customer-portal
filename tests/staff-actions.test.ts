/** Staff document requests, messages, renewals, bank results and restricted-industry orders. */
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  auditEvents,
  catalogDocumentRequirements,
  companies,
  documentRequests,
  documents,
  notifications,
  renewals,
  users,
} from '@/lib/db/schema';
import { buildChecklist } from '@/lib/catalog/checklist';
import { bankMessage } from '@/lib/notify/events';
import { planReminders, type ReminderData } from '@/lib/notify/plan';
import { pendingScreenings, RESTRICTED, SCREENED } from '@/lib/orders/screening';
import { parseDocumentRequest, parseRenewalDate, parseStaffMessage } from '@/lib/staff/requests';

type Op = { kind: string; table?: unknown; values?: Record<string, unknown>; where?: unknown };
let ops: Op[] = [];
let rows = new Map<unknown, unknown[]>();
let keys = new Set<string>();

// Drizzle-style stub: fixed rows per table, and a notifications insert that honours the unique dedupe key.
function chain(kind: string, table?: unknown) {
  const op: Op = { kind, table };
  const c: Record<string, unknown> = {};
  c.from = (t: unknown) => ((op.table = t), c);
  c.values = (v: Record<string, unknown>) => ((op.values = v), c);
  c.set = (v: Record<string, unknown>) => ((op.values = v), c);
  c.where = (w: unknown) => ((op.where = w), c);
  for (const m of ['innerJoin', 'leftJoin', 'orderBy', 'limit', 'for', 'returning', 'onConflictDoNothing', 'onConflictDoUpdate']) c[m] = () => c;
  c.then = (resolve: (v: unknown) => unknown) => {
    ops.push(op);
    if (kind === 'insert' && op.table === notifications) {
      const key = op.values!.dedupe_key as string;
      if (keys.has(key)) return resolve([]);
      keys.add(key);
      return resolve([{ id: `n${keys.size}` }]);
    }
    if (kind === 'insert' && op.table === documents) return resolve([{ id: 'doc1' }]);
    return resolve(kind === 'select' ? (rows.get(op.table) ?? []) : []);
  };
  return c;
}

vi.mock('@/lib/db', () => {
  const db = {
    select: () => chain('select'),
    insert: (t: unknown) => chain('insert', t),
    update: (t: unknown) => chain('update', t),
    transaction: (fn: (tx: unknown) => unknown): unknown => fn(db),
  };
  return { db };
});
const sendUpdateEmail = vi.fn();
vi.mock('@/lib/email', () => ({ sendUpdateEmail: (...a: unknown[]) => sendUpdateEmail(...a) }));
const sendWhatsAppMessage = vi.fn();
vi.mock('@/lib/whatsapp', () => ({ sendWhatsAppMessage: (...a: unknown[]) => sendWhatsAppMessage(...a) }));
const requireStaff = vi.fn();
vi.mock('@/lib/staff/session', () => ({ requireStaff: () => requireStaff() }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 't' }) }) }));
vi.mock('@/lib/auth', () => ({ verifyToken: async () => ({ userId: 'u1', role: 'client', email: 'client@example.test' }) }));
vi.mock('@/lib/r2', () => ({
  storageConfigured: () => true,
  getPresignedUploadUrl: async () => 'https://storage.test/put',
  getFileInfo: async () => ({ size: 10, contentType: 'application/pdf' }),
}));

const ID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-11-28T06:00:00Z');
const signIn = (dbRole: string, userId = 'va1') => requireStaff.mockResolvedValue({ userId, dbRole, name: 'S', role: dbRole });
const company = (over: Record<string, unknown> = {}) => ({
  id: ID,
  user_id: 'u1',
  company_name: 'Acme',
  jurisdiction: 'hong-kong',
  package_key: null,
  status: 'active',
  stage: 'documents_under_review',
  bank_stage: 'submitted_to_provider',
  assigned_to: 'va1',
  ...over,
});
// The same row answers both the joined lookup (company + account) and the client lookup for delivery.
const client = { id: 'u1', email: 'client@example.test', whatsapp_number: '+10000000000', email_alerts_enabled: true, whatsapp_alerts_enabled: true };
const audited = () => ops.filter((o) => o.kind === 'insert' && o.table === auditEvents).map((o) => o.values!);
const post = (body: unknown, method = 'POST') => new Request('http://localhost', { method, body: JSON.stringify(body) }) as never;
const params = { params: Promise.resolve({ id: ID }) };
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

beforeEach(() => {
  ops = [];
  keys = new Set();
  rows = new Map<unknown, unknown[]>([
    [companies, [{ company: company(), accountStatus: 'active' }]],
    [users, [client]],
  ]);
  sendUpdateEmail.mockReset().mockResolvedValue(true);
  sendWhatsAppMessage.mockReset().mockResolvedValue({ success: true });
  requireStaff.mockReset();
});

const row = (key: string, required = true) => ({ key, label: key, help: null, required, package_key: null, sort: 0 });
const asked = (key: string, over: Record<string, unknown> = {}) => ({
  requirement_key: key,
  label: `Label ${key}`,
  note: null,
  due_date: new Date('2026-12-05T00:00:00Z'),
  ...over,
});

describe('checklist with staff requests', () => {
  it('makes a requested item required, and adds a custom one with its date and note', () => {
    const items = buildChecklist('self_ubo', [row('passport', false)], [], [asked('passport'), asked('custom:abc', { note: 'Both sides.' })]);
    expect(items.map((i) => [i.key, i.required])).toEqual([['passport', true], ['custom:abc', true]]);
    expect(items[0].help).toBe('Needed by 05 Dec 2026.');
    expect(items[1]).toMatchObject({ label: 'Label custom:abc', help: 'Needed by 05 Dec 2026. Both sides.', status: 'not_uploaded' });
  });
});

it('drops a request for a catalog item that has since left the list', () => {
  expect(buildChecklist('self_ubo', [], [], [asked('retired')])).toEqual([]);
});

describe('parseDocumentRequest', () => {
  const list = buildChecklist('self_ubo', [row('passport'), row('address')], [
    { id: 'd1', requirement_key: 'address', review_status: 'uploaded', rejection_reason: null, created_at: NOW },
  ]);
  const parse = (body: Record<string, unknown>) => parseDocumentRequest(body, list, NOW);

  it('takes a listed item or a custom name, with a due date', () => {
    expect(parse({ requirementKey: 'passport', dueDate: '2026-11-28' })).toMatchObject({ ok: true, value: { key: 'passport' } });
    const a = parse({ label: 'Tax  letter', dueDate: '2026-12-05' });
    const b = parse({ label: 'tax letter', dueDate: '2026-12-09' });
    expect(a.ok && b.ok && a.value.key === b.value.key && a.value.key.startsWith('custom:')).toBe(true);
    // Typing the name of a listed document asks for that document, not a second copy of it.
    expect(parse({ label: 'PASSPORT', dueDate: '2026-12-05' })).toMatchObject({ ok: true, value: { key: 'passport' } });
  });

  it.each([
    [{ requirementKey: 'passport' }],
    [{ requirementKey: 'passport', dueDate: '2026-11-27' }],
    [{ requirementKey: 'passport', dueDate: '2027-02-31' }],
    [{ requirementKey: 'passport', dueDate: '2028-01-01' }],
    [{ requirementKey: 'nothing', dueDate: '2026-12-05' }],
    [{ requirementKey: 'address', dueDate: '2026-12-05' }], // already uploaded: review it first
    [{ label: 'ab', dueDate: '2026-12-05' }],
  ])('refuses %o', (body) => expect(parse(body).ok).toBe(false));
});

describe('parseStaffMessage', () => {
  it('flattens line breaks (WhatsApp refuses them) and always keeps a portal copy', () => {
    const r = parseStaffMessage({ title: 'Update', message: 'Line one\n\nline   two', whatsapp: true });
    expect(r).toMatchObject({ ok: true, value: { message: 'Line one line two', channels: ['in_portal', 'whatsapp'] } });
  });
  it.each([
    [{ title: 'Update', message: 'Hello there' }], // no channel
    [{ title: 'Up', message: 'Hello there', email: true }],
    [{ title: 'Update', message: 'x'.repeat(601), email: true }],
  ])('refuses %o', (body) => expect(parseStaffMessage(body).ok).toBe(false));
});

it('accepts an overdue renewal date but not a mistyped year', () => {
  expect(parseRenewalDate('2026-11-01', NOW)).not.toBeNull();
  expect(parseRenewalDate('2062-11-01', NOW)).toBeNull();
});

describe('reminders for requested documents', () => {
  const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
  const data = (requestedAt: Date, stage: 'incorporated' | 'cancelled' = 'incorporated'): ReminderData => ({
    companies: [{ id: 'c1', userId: 'u1', name: 'Acme', jurisdiction: 'hong-kong', packageKey: null, stage, stageChangedAt: daysAgo(20), onHold: false, waitingOn: null }],
    renewals: [],
    requirements: [],
    paid: [],
    uploads: [],
    requests: [{ ...asked('custom:abc'), company_id: 'c1', requested_at: requestedAt }],
    holds: [],
  });

  it('chases at 3 and 7 days, even after filing', () => {
    expect(planReminders(data(daysAgo(2)), NOW)).toEqual([]);
    const three = planReminders(data(daysAgo(3)), NOW);
    expect(three[0].message.message).toContain('Label custom:abc');
    expect(three[0].message.dedupeKey.endsWith(':3')).toBe(true);
    expect(planReminders(data(daysAgo(8)), NOW)[0].message.dedupeKey.endsWith(':7')).toBe(true);
  });

  it('counts from the rejection when the answer to a request is rejected', () => {
    const d = data(daysAgo(20));
    d.uploads = [
      { id: 'd1', companyId: 'c1', requirement_key: 'custom:abc', review_status: 'rejected', rejection_reason: 'Blurry', created_at: daysAgo(5), reviewedAt: daysAgo(3) },
    ];
    expect(planReminders(d, NOW)[0].message.dedupeKey).toBe(`doc-reminder:c1:${daysAgo(3).getTime()}:3`);
  });

  it('leaves a cancelled application alone', () => {
    expect(planReminders(data(daysAgo(3), 'cancelled'), NOW)).toEqual([]);
  });
});

describe('POST /api/admin/companies/:id/document-requests', () => {
  const call = async (body: unknown = { label: 'Tax letter', dueDate: inDays(5) }) =>
    (await import('@/app/api/admin/companies/[id]/document-requests/route')).POST(post(body), params);
  beforeEach(() => {
    rows.set(catalogDocumentRequirements, []).set(documents, []).set(documentRequests, []);
  });

  it.each([
    ['incorporation_va', 'someone-else'],
    ['marketing_va', 'va1'],
  ])('hides the client from %s (%s)', async (role, userId) => {
    signIn(role, userId);
    expect((await call()).status).toBe(404);
    expect(sendUpdateEmail).not.toHaveBeenCalled();
  });

  it('records, sends by email and WhatsApp once, and logs it', async () => {
    signIn('incorporation_va');
    const first = await call();
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ delivery: { email_status: 'sent', whatsapp_status: 'sent' } });
    expect(ops.filter((o) => o.kind === 'insert' && o.table === documentRequests)).toHaveLength(1);
    expect(audited()[0]).toMatchObject({ action: 'document.requested', company_id: ID });
    expect((await call()).status).toBe(409);
    expect(sendWhatsAppMessage).toHaveBeenCalledTimes(1);
  });

  it('refuses an unpaid or cancelled application', async () => {
    signIn('super_admin');
    rows.set(companies, [{ company: company({ status: 'lead' }), accountStatus: 'active' }]);
    expect((await call()).status).toBe(404);
    rows.set(companies, [{ company: company({ stage: 'cancelled' }), accountStatus: 'active' }]);
    expect((await call()).status).toBe(409);
  });
});

describe('uploading a custom requested document', () => {
  const call = async (step: 'presign' | 'confirm', extra: Record<string, unknown>) => {
    const route = step === 'presign' ? await import('@/app/api/vault/presign/route') : await import('@/app/api/vault/confirm/route');
    const file = { company_id: ID, requirement_key: 'custom:abc', file_name: 'letter.pdf', file_size: 10, mime_type: 'application/pdf' };
    return route.POST(post({ ...file, ...extra }));
  };
  const upload = () => call('presign', { two_step: true });
  const saved = () => ops.filter((o) => o.kind === 'insert' && o.table === documents);
  const asks = (table: unknown) => new PgDialect().sqlToQuery(ops.find((o) => o.table === table)!.where as never).params;
  beforeEach(() => {
    rows.set(companies, [company()]).set(documents, []).set(documentRequests, []);
  });

  it('is refused unless staff asked this company for it', async () => {
    expect((await upload()).status).toBe(400);
    expect(asks(documentRequests)).toEqual([ID, 'custom:abc']);
    expect(saved()).toHaveLength(0);
  });

  it("is refused for a company that is not the client's", async () => {
    rows.set(companies, []).set(documentRequests, [{ key: 'custom:abc' }]);
    expect((await upload()).status).toBe(404);
    expect(asks(companies)).toEqual([ID, 'u1', 'lead']);
    expect(saved()).toHaveLength(0);
  });

  it('is saved against the request once the file has arrived', async () => {
    rows.set(documentRequests, [{ key: 'custom:abc' }]);
    const res = await upload();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ upload_url: 'https://storage.test/put' });
    expect(saved()).toHaveLength(0);
    expect((await call('confirm', { r2_key: 'vault/u1/2026/11/abc_letter.pdf' })).status).toBe(200);
    expect(saved()[0].values).toMatchObject({ requirement_key: 'custom:abc', category: 'other', company_id: ID, user_id: 'u1' });
  });
});

describe('POST /api/admin/companies/:id/messages', () => {
  const body = { title: 'Update', message: 'We filed it today.', email: true, whatsapp: true };
  const call = async () => (await import('@/app/api/admin/companies/[id]/messages/route')).POST(post(body), params);

  it('is limited to a VA\'s own clients', async () => {
    signIn('incorporation_va', 'someone-else');
    expect((await call()).status).toBe(404);
    expect(sendWhatsAppMessage).not.toHaveBeenCalled();
  });

  it('reports each channel, so a failed WhatsApp send is visible', async () => {
    signIn('incorporation_va');
    sendWhatsAppMessage.mockResolvedValue({ success: false });
    const res = await call();
    expect(await res.json()).toEqual({ delivery: { email_status: 'sent', whatsapp_status: 'failed' } });
    expect(sendWhatsAppMessage).toHaveBeenCalledWith('+10000000000', 'gcc_client_update', 'en', [
      { type: 'text', text: 'Update' },
      { type: 'text', text: 'We filed it today.' },
    ]);
    expect(audited()[0]).toMatchObject({ actor_id: 'va1', action: 'message.sent' });
    expect((await call()).status).toBe(409);
  });
});

describe('renewal records', () => {
  const add = async (body: unknown = { type: 'annual_return', dueDate: inDays(60) }) =>
    (await import('@/app/api/admin/companies/[id]/renewals/route')).POST(post(body), params);
  const change = async (body: unknown) => (await import('@/app/api/admin/renewals/[id]/route')).PATCH(post(body, 'PATCH'), params);

  it('is for Super Admin and Operations only', async () => {
    signIn('incorporation_va');
    expect((await add()).status).toBe(404);
  });

  it('adds one per type and year', async () => {
    signIn('operations');
    rows.set(renewals, []);
    expect((await add()).status).toBe(200);
    expect(audited()[0]).toMatchObject({ action: 'renewal.added' });
    rows.set(renewals, [{ id: 'r1' }]);
    expect((await add()).status).toBe(409);
    expect((await add({ type: 'other', dueDate: inDays(60) })).status).toBe(400);
  });

  it('takes a status or a date, never both or neither', async () => {
    signIn('super_admin');
    rows.set(renewals, [{ id: ID, company_id: ID, status: 'upcoming', due_date: NOW }]);
    expect((await change({})).status).toBe(400);
    expect((await change({ status: 'paid', dueDate: inDays(9) })).status).toBe(400);
    expect((await change({ status: 'invoiced' })).status).toBe(400);
    expect((await change({ status: 'renewed' })).status).toBe(200);
    expect(ops.find((o) => o.kind === 'update' && o.table === renewals)!.values).toEqual({ status: 'renewed' });
  });
});

describe('bank results reach the client', () => {
  const ref = { id: ID, name: 'Acme' };

  it('has a message for approval and for rejection with its reason', () => {
    expect(bankMessage('approved', ref, NOW)!.channels).toContain('whatsapp');
    expect(bankMessage('rejected', ref, NOW, 'Address could not\nbe verified.')!.message).toContain('Reason: Address could not be verified. Contact');
  });

  it('notifies from the bank route when staff mark it rejected', async () => {
    signIn('super_admin');
    rows.set(companies, [company()]).set(auditEvents, []);
    const { POST } = await import('@/app/api/admin/companies/[id]/bank/route');
    expect((await POST(post({ action: 'move', to: 'rejected', reason: 'Not eligible' }), params)).status).toBe(200);
    expect(sendWhatsAppMessage).toHaveBeenCalledTimes(1);
    expect(sendUpdateEmail.mock.calls[0][2]).toContain('Not eligible');
  });
});

describe('restricted-industry orders', () => {
  const event = (action: string, entityId: string, hour: number) => ({ action, entityId, at: new Date(Date.UTC(2026, 10, 28, hour)) });

  it('stay listed until handled, and come back if the client tries again', () => {
    const events = [event(RESTRICTED, 'a', 1), event(RESTRICTED, 'b', 2), event(SCREENED, 'a', 3)];
    expect(pendingScreenings(events).map((e) => e.entityId)).toEqual(['b']);
    expect(pendingScreenings([...events, event(RESTRICTED, 'a', 4)]).map((e) => e.entityId)).toEqual(['a', 'b']);
  });

  it('emails the screeners without naming the client', async () => {
    rows.set(users, [{ email: 'ops@example.test' }]);
    await (await import('@/lib/orders/screening-alert')).alertScreeners('hong-kong');
    expect(sendUpdateEmail).toHaveBeenCalledWith('ops@example.test', 'Order needs a manual review', expect.stringContaining('hong-kong'), '/admin/dashboard');
    const who = new PgDialect().sqlToQuery(ops[0].where as never).params;
    expect(who).toEqual(['super_admin', 'admin', 'operations', 'active']);
  });

  it('can only be marked handled by Super Admin or Operations', async () => {
    const { POST } = await import('@/app/api/admin/orders/[id]/screened/route');
    rows.set(auditEvents, [{ id: 'e1' }]);
    signIn('incorporation_va');
    expect((await POST(post({}), params)).status).toBe(403);
    signIn('operations');
    expect((await POST(post({}), params)).status).toBe(200);
    expect(audited()[0]).toMatchObject({ action: SCREENED, entity_id: ID });
  });
});
