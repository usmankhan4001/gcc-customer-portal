import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditEvents, companies, notifications, renewals, users } from '@/lib/db/schema';

// Drizzle-style stub: fixed rows per table, and a notifications insert that honours the unique dedupe key.
let rows = new Map<unknown, unknown[]>();
let keys = new Set<string>();
let audit: Record<string, unknown>[] = [];

function chain(kind: 'select' | 'insert' | 'update', table?: unknown) {
  let values: Record<string, unknown> = {};
  const c: Record<string, unknown> = {};
  c.from = (t: unknown) => ((table = t), c);
  c.values = (v: Record<string, unknown>) => ((values = v), c);
  for (const m of ['set', 'where', 'innerJoin', 'limit', 'returning', 'onConflictDoNothing']) c[m] = () => c;
  c.then = (resolve: (v: unknown) => unknown) => {
    if (kind === 'select') return resolve(rows.get(table) ?? []);
    if (kind === 'insert' && table === auditEvents) audit.push(values);
    if (kind === 'insert' && table === notifications) {
      const key = values.dedupe_key as string;
      if (keys.has(key)) return resolve([]);
      keys.add(key);
      return resolve([{ id: `n${keys.size}` }]);
    }
    return resolve([]);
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
const sendUpdateEmail = vi.fn().mockResolvedValue(true);
vi.mock('@/lib/email', () => ({ sendUpdateEmail: (...a: unknown[]) => sendUpdateEmail(...a) }));
const sendWhatsAppMessage = vi.fn().mockResolvedValue({ success: true });
vi.mock('@/lib/whatsapp', () => ({ sendWhatsAppMessage: (...a: unknown[]) => sendWhatsAppMessage(...a) }));
const requireStaff = vi.fn();
vi.mock('@/lib/staff/session', () => ({ requireStaff: () => requireStaff() }));

const RENEWAL_ID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-11-28T06:00:00Z');
const DUE = new Date('2026-12-28T00:00:00Z');
const client = { id: 'u1', email: 'client@example.test', whatsapp_number: '+10000000000', email_alerts_enabled: true, whatsapp_alerts_enabled: true };

beforeEach(() => {
  keys = new Set();
  audit = [];
  rows = new Map<unknown, unknown[]>([
    [users, [client]],
    [companies, [{ id: 'c1', userId: 'u1', name: 'Acme', jurisdiction: 'hong-kong', packageKey: null, stage: 'documents_delivered', stageChangedAt: NOW, onHold: false, waitingOn: null }]],
    [renewals, [{ id: RENEWAL_ID, companyId: 'c1', year: 2026, dueDate: DUE }]],
  ]);
  sendUpdateEmail.mockClear();
  sendWhatsAppMessage.mockClear();
  requireStaff.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe('runReminders', () => {
  it('sends each reminder once, however often it runs', async () => {
    const { runReminders } = await import('@/lib/notify/run');
    expect(await runReminders(NOW)).toEqual({ due: 1, sent: 1, alreadySent: 0, failed: 0 });
    expect(await runReminders(NOW)).toEqual({ due: 1, sent: 0, alreadySent: 1, failed: 0 });
    // The next day is still inside the same 30-day mark.
    expect(await runReminders(new Date('2026-11-29T06:00:00Z'))).toMatchObject({ sent: 0, alreadySent: 1 });
    expect(sendUpdateEmail).toHaveBeenCalledTimes(1);
    expect(sendWhatsAppMessage).toHaveBeenCalledTimes(1);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: 'reminder.sent', company_id: 'c1' });
  });

  it('sends once when two runs overlap', async () => {
    const { runReminders } = await import('@/lib/notify/run');
    await Promise.all([runReminders(NOW), runReminders(NOW)]);
    expect(sendUpdateEmail).toHaveBeenCalledTimes(1);
  });

  it('sends the 60, 30 and 15 day reminders once each over daily runs', async () => {
    const { runReminders } = await import('@/lib/notify/run');
    // Daily from 60 days before the due date to 8 days before it.
    for (let left = 60; left >= 8; left--) await runReminders(new Date(DUE.getTime() - left * 86_400_000 + 6 * 3_600_000));
    expect([...keys]).toEqual([60, 30, 15].map((mark) => `renewal:${RENEWAL_ID}:2026-12-28:${mark}`));
    expect(sendUpdateEmail).toHaveBeenCalledTimes(3);
  });

  it('sends the next mark when it is reached', async () => {
    const { runReminders } = await import('@/lib/notify/run');
    await runReminders(NOW);
    expect(await runReminders(new Date('2026-12-21T06:00:00Z'))).toMatchObject({ sent: 1 });
    expect(sendUpdateEmail).toHaveBeenCalledTimes(2);
  });
});

describe('POST /api/cron/reminders', () => {
  const call = async (authorization?: string) => {
    const { POST } = await import('@/app/api/cron/reminders/route');
    const headers: Record<string, string> = authorization ? { authorization } : {};
    return POST(new Request('http://localhost/api/cron/reminders', { method: 'POST', headers }));
  };

  it.each(['', '   '])('refuses to run when the secret is "%s"', async (secret) => {
    vi.stubEnv('CRON_SECRET', secret);
    expect((await call('Bearer ')).status).toBe(503);
    expect(sendUpdateEmail).not.toHaveBeenCalled();
  });

  it.each([undefined, 'Bearer wrong', 'Bearer s3cret-longer', 's3cret'])('rejects %s', async (header) => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    expect((await call(header)).status).toBe(401);
    expect(sendUpdateEmail).not.toHaveBeenCalled();
  });

  it('runs with the right secret and returns counts only', async () => {
    vi.stubEnv('CRON_SECRET', 's3cret');
    const res = await call('Bearer s3cret');
    expect(res.status).toBe(200);
    expect(Object.keys(await res.json()).sort()).toEqual(['alreadySent', 'due', 'failed', 'fileDeletions', 'sent', 'taskAlerts']);
  });
});

describe('POST /api/admin/renewals/:id/remind', () => {
  const call = async () => {
    const { POST } = await import('@/app/api/admin/renewals/[id]/remind/route');
    return POST(new Request('http://localhost', { method: 'POST' }), { params: Promise.resolve({ id: RENEWAL_ID }) });
  };
  const joined = (over: { status?: string; accountStatus?: string } = {}) =>
    rows.set(renewals, [
      {
        renewal: { id: RENEWAL_ID, renewal_year: 2026, due_date: DUE, status: over.status ?? 'upcoming' },
        company: { id: 'c1', user_id: 'u1', company_name: 'Acme', status: 'active', stage: 'documents_delivered', assigned_to: 'va1' },
        accountStatus: over.accountStatus ?? 'active',
      },
    ]);
  const signIn = (dbRole: string, userId = 'va1') => requireStaff.mockResolvedValue({ userId, dbRole, name: 'S', role: dbRole });

  it('needs a staff session', async () => {
    requireStaff.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
  });

  it.each([
    ['incorporation_va', 'someone-else'],
    ['marketing_va', 'va1'],
  ])('hides the renewal from %s (%s)', async (role, userId) => {
    joined();
    signIn(role, userId);
    expect((await call()).status).toBe(404);
    expect(sendUpdateEmail).not.toHaveBeenCalled();
  });

  it.each([{ status: 'paid' }, { accountStatus: 'disabled' }])('refuses %o', async (over) => {
    joined(over);
    signIn('super_admin');
    expect((await call()).status).toBe(409);
    expect(sendUpdateEmail).not.toHaveBeenCalled();
  });

  it('sends once a day and records who sent it', async () => {
    joined();
    signIn('incorporation_va');
    expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(409);
    expect(sendUpdateEmail).toHaveBeenCalledTimes(1);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actor_id: 'va1', action: 'reminder.sent' });
  });
});

describe('sendUpdateEmail', () => {
  it('reports a failure that Resend returns without throwing', async () => {
    vi.doMock('resend', () => ({
      Resend: class {
        emails = { send: async () => ({ data: null, error: { message: 'rate limit' } }) };
      },
    }));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const real = await vi.importActual<typeof import('@/lib/email')>('@/lib/email');
    expect(await real.sendUpdateEmail('a@example.test', 't', 'm', '/x')).toBe(false);
    quiet.mockRestore();
  });
});
