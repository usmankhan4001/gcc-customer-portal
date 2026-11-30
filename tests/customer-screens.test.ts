import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateToken } from '@/lib/auth';
import { catalogHeadline, formatTimelineNote } from '@/lib/catalog/quote';
import { parseCompanyImport } from '@/lib/companies/import';
import { documentInScope, isUnlinked, notificationInScope, orderInScope, pickCompany } from '@/lib/companies/scope';
import { EMPTY_DRAFT, readDraft, writeDraft } from '@/lib/onboarding/wizard';
import { checkEssentialDocuments } from '@/lib/vault/locker';

// Chainable drizzle-style stub: every builder method returns the chain, awaiting it yields the next `queue` entry.
let queue: unknown[][] = [];
let failUpdate: unknown;
const inserted: Record<string, unknown>[] = [];
const chain: Record<string, unknown> = {};
for (const m of ['from', 'where', 'orderBy', 'limit', 'set', 'returning', 'onConflictDoNothing']) chain[m] = () => chain;
chain.values = (v: Record<string, unknown>) => (inserted.push(v), chain);
chain.then = (resolve: (v: unknown) => unknown) => resolve(queue.shift() ?? []);
const db = {
  select: () => chain,
  insert: () => chain,
  update: () => {
    if (failUpdate) throw failUpdate;
    return chain;
  },
  transaction: async (fn: (tx: unknown) => unknown) => fn(db),
};
vi.mock('@/lib/db', () => ({ db }));

let cookie: string | undefined;
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (cookie ? { value: cookie } : undefined), set: vi.fn() }),
}));
let session: { userId: string; email: string; role: string } | null = null;
vi.mock('@/lib/session', () => ({ getServerSession: async () => session }));
vi.mock('@/lib/posthog-server', () => ({ captureServerEvent: vi.fn(), identifyServer: vi.fn() }));
vi.mock('@/lib/email', () => ({ sendWelcomeEmail: async () => {} }));

const post = (body: unknown, ip = '1.1.1.1') =>
  new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body), headers: { 'cf-connecting-ip': ip } });

beforeEach(() => {
  queue = [];
  failUpdate = undefined;
  inserted.length = 0;
  cookie = undefined;
  session = null;
});

describe('timeline note', () => {
  it('never says "depending on Depends on"', () => {
    expect(formatTimelineNote('Depends on how fast documents are signed')).toBe('Depends on how fast documents are signed.');
    expect(formatTimelineNote('how fast documents are signed.')).toBe('Depends on how fast documents are signed.');
    expect(formatTimelineNote('depending on the registry')).toBe('Depending on the registry.');
    expect(formatTimelineNote('  ')).toBeNull();
  });
});

describe('essential documents', () => {
  it('uses the Hong Kong list for the portal slug', () => {
    expect(checkEssentialDocuments('hong-kong', []).requiredDocuments).toEqual(checkEssentialDocuments('hk', []).requiredDocuments);
  });
});

describe('catalog headline', () => {
  const row = { active: true, currency: 'USD', price_cents: 200000, timeline_min_days: 10, timeline_max_days: 20 };
  it('takes the lowest orderable price and the overall range', () => {
    const cheaper = { ...row, price_cents: 150000, timeline_min_days: 15, timeline_max_days: 30 };
    const hidden = { ...row, price_cents: 100, active: false };
    expect(catalogHeadline([row, cheaper, hidden])).toEqual({ from: 'USD 1,500', timeline: '10 to 30 days' });
  });
  it('shows nothing rather than a made-up figure', () => {
    expect(catalogHeadline([{ ...row, price_cents: null }])).toEqual({ from: null, timeline: null });
    expect(catalogHeadline([])).toEqual({ from: null, timeline: null });
  });
});

describe('onboarding saved progress', () => {
  const draft = { ...EMPTY_DRAFT, step: 3, fullName: 'Ann', email: 'ann@example.com', goal: 'privacy' };
  it('restores the step and answers', () => {
    expect(readDraft(writeDraft(draft))).toEqual(draft);
  });
  it('never stores a password', () => {
    expect(writeDraft({ ...draft, password: 'secret-pass' } as typeof draft)).not.toContain('secret-pass');
  });
  it('falls back safely on damaged or tampered text', () => {
    expect(readDraft('not json')).toEqual(EMPTY_DRAFT);
    expect(readDraft(null)).toEqual(EMPTY_DRAFT);
    expect(readDraft(JSON.stringify({ step: 9, goal: 'x', wantsRelocation: 'yes' }))).toEqual(EMPTY_DRAFT);
    // No skipping past the required answers.
    expect(readDraft(JSON.stringify({ step: 3 })).step).toBe(1);
  });
});

describe('POST /api/onboarding/complete', () => {
  const body = { fullName: 'Ann', email: 'ann@example.com', password: 'long-enough', goal: 'privacy', timeline: 'asap', budgetBand: '50k_150k' };
  const run = async (b: unknown, ip?: string) => (await import('@/app/api/onboarding/complete/route')).POST(post(b, ip));

  it('rejects a short password instead of dropping it', async () => {
    expect((await run({ ...body, password: '123' })).status).toBe(400);
    expect(inserted).toHaveLength(0);
  });

  it('records the goal and timeline answers', async () => {
    const userId = '00000000-0000-4000-8000-000000000001';
    // existing-account check, created user, lead match, event row
    queue = [[], [{ id: userId, email: 'ann@example.com', role: 'client', full_name: 'Ann', whatsapp_number: 'temp_x' }], [], [{}]];
    expect((await run(body, '2.2.2.2')).status).toBe(200);
    expect(inserted.at(-1)).toMatchObject({
      event_type: 'lead.onboarding_completed',
      user_id: userId,
      payload: { goal: 'privacy', timeline: 'asap', budgetBand: '50k_150k' },
    });
  });

  it('answers 409, not 500, when a signed-in client picks a taken email', async () => {
    cookie = await generateToken({ userId: 'u1', email: '', role: 'client' });
    queue = [[{ id: 'u1', role: 'client', whatsapp_number: '+971501111111' }]];
    failUpdate = { cause: { code: '23505' } };
    expect((await run(body)).status).toBe(409);
  });
});

describe('company scoping', () => {
  const list = [{ id: 'new' }, { id: 'old' }];
  it('selects only among the client own companies', () => {
    expect(pickCompany(list, 'old')?.id).toBe('old');
    expect(pickCompany(list, 'someone-else', 'old')?.id).toBe('old');
    expect(pickCompany(list, 'someone-else')?.id).toBe('new');
    expect(pickCompany([], 'x')).toBeUndefined();
  });
  it('keeps documents, orders and messages to the selected company', () => {
    const two = ['new', 'old'];
    expect(documentInScope({ company_id: 'new' }, 'new', two)).toBe(true);
    expect(documentInScope({ company_id: 'old' }, 'new', two)).toBe(false);
    expect(documentInScope({ company_id: null }, 'new', two)).toBe(false);
    expect(documentInScope({ company_id: null }, 'new', ['new'])).toBe(true);
    // A file uploaded against an unpaid draft must not disappear.
    expect(documentInScope({ company_id: 'draft' }, 'new', ['new'])).toBe(true);
    expect(documentInScope({ company_id: 'draft' }, undefined, [])).toBe(true);
    expect(isUnlinked({ company_id: 'draft' }, two)).toBe(true);
    expect(orderInScope({ company_id: 'old' }, 'new', ['new', 'old'])).toBe(false);
    expect(orderInScope({ company_id: 'draft' }, 'new', ['new', 'old'])).toBe(true);
    expect(notificationInScope({ link_url: '/dashboard?company=old' }, 'new', ['new', 'old'])).toBe(false);
    expect(notificationInScope({ link_url: '/support' }, 'new', ['new', 'old'])).toBe(true);
    expect(notificationInScope({ link_url: null }, 'new', ['new', 'old'])).toBe(true);
  });
});

describe('bring your company', () => {
  const good = {
    companyName: 'Falcon Trading',
    jurisdiction: 'uae',
    registrationNumber: 'AB-123 456',
    businessActivity: 'General trading of office goods',
    documents: ['trade_license', 'made_up'],
  };
  const now = new Date('2026-11-30T00:00:00Z');

  it('validates the details', () => {
    const parsed = parseCompanyImport(good, now);
    expect(parsed).toMatchObject({ ok: true, dedupe: 'uae:ab123456' });
    expect(parsed.ok && parsed.notes).toContain('Trade licence or business registration');
    expect(parsed.ok && parsed.notes).not.toContain('made_up');
    for (const bad of [
      { companyName: '' },
      { jurisdiction: 'atlantis' },
      { registrationNumber: '---' },
      { incorporationDate: '2025-02-31' },
      { incorporationDate: '2030-01-01' },
      { licenceExpiry: 'soon' },
      { businessActivity: 'short' },
    ]) {
      expect(parseCompanyImport({ ...good, ...bad }, now).ok, JSON.stringify(bad)).toBe(false);
    }
    expect(parseCompanyImport(null).ok).toBe(false);
  });

  const run = async (b: unknown) => (await import('@/app/api/companies/import/route')).POST(post(b));

  it('requires a session', async () => {
    expect((await run(good)).status).toBe(401);
    expect(inserted).toHaveLength(0);
  });

  it('creates one import_review task for the signed-in client, with an audit row and no company', async () => {
    session = { userId: 'u1', email: 'a@example.com', role: 'client' };
    queue = [[{ id: 't1' }]];
    const res = await run({ ...good, userId: 'someone-else' });
    expect(await res.json()).toEqual({ success: true, alreadySent: false });
    expect(inserted).toHaveLength(2);
    expect(inserted[0]).toMatchObject({ kind: 'import_review', user_id: 'u1', created_by: 'u1', dedupe_key: 'import:u1:uae:ab123456' });
    expect(inserted[1]).toMatchObject({ action: 'company.import_requested', actor_id: 'u1' });
  });

  it('says so, and writes no second audit row, when the same company was already sent', async () => {
    session = { userId: 'u1', email: '', role: 'client' };
    const res = await run(good);
    expect(await res.json()).toEqual({ success: true, alreadySent: true });
    expect(inserted).toHaveLength(1);
  });
});
