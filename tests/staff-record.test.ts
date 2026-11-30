/**
 * Client record, internal notes, tasks and overdue alerts, failed messages, completion estimates and the
 * identity check result (#8, #40, #42). Real route handlers against a small in-memory database.
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Column, getTableName, is, type SQL, type Table } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { NextRequest } from 'next/server';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ProgressEstimate from '@/components/portal/ProgressEstimate';
import { auditEvents, clientNotes, companies, documents, notifications, orders, tasks, users } from '@/lib/db/schema';
import { loadClientRecord, milestonesFor } from '@/lib/staff/client-record';
import { failedMessages } from '@/lib/staff/queries';
import type { StaffSession } from '@/lib/staff/session';
import { runTaskAlerts } from '@/lib/staff/task-alerts';
import { canSeeTask, parseDueDate, TASK_KIND_LABEL } from '@/lib/staff/tasks';
import { itemsFor } from '@/app/admin/admin-nav';

type Row = Record<string, any>;
const tables = vi.hoisted(() => new Map<string, Record<string, any>[]>());
const rowsOf = (t: Table): Row[] => {
  const name = getTableName(t);
  if (!tables.has(name)) tables.set(name, []);
  return tables.get(name)!;
};

// Applies the `=` conditions on the queried table; everything else is left to the code under test.
vi.mock('@/lib/db', () => {
  const dialect = new PgDialect();
  const query = (kind: 'select' | 'insert' | 'update', table?: Table, projection?: Row) => {
    let where: SQL | undefined;
    let values: Row = {};
    const matches = (row: Row) => {
      if (!where) return true;
      const { sql, params } = dialect.sqlToQuery(where);
      if (sql.includes(' or ')) return true;
      return [...sql.matchAll(/"(\w+)"\."(\w+)" = \$(\d+)/g)].every(
        ([, t, column, n]) => t !== getTableName(table!) || row[column] === params[Number(n) - 1],
      );
    };
    const pick = (row: Row, value: unknown): unknown => {
      if (!is(value, Column)) return row;
      if (value.table === table) return row[value.name];
      return rowsOf(value.table).find((r) => r.id === row.user_id)?.[value.name];
    };
    const run = () => {
      const all = rowsOf(table!);
      if (kind === 'insert') {
        if (values.dedupe_key && all.some((r) => r.dedupe_key === values.dedupe_key)) return [];
        const added = { id: randomUUID(), created_at: new Date(), ...values };
        all.push(added);
        return [added];
      }
      const found = all.filter(matches);
      if (kind === 'update') found.forEach((r) => Object.assign(r, values));
      return found.map((r) => (projection ? Object.fromEntries(Object.entries(projection).map(([k, v]) => [k, pick(r, v)])) : { ...r }));
    };
    const q: any = {
      from: (t: Table) => ((table = t), q),
      where: (w: SQL) => ((where = w), q),
      set: (v: Row) => ((values = v), q),
      values: (v: Row) => ((values = v), q),
      then: (ok: any, fail: any) => Promise.resolve().then(run).then(ok, fail),
    };
    for (const m of ['innerJoin', 'leftJoin', 'orderBy', 'limit', 'for', 'returning', 'onConflictDoNothing', 'groupBy']) q[m] = () => q;
    return q;
  };
  const db = {
    select: (p?: Row) => query('select', undefined, p),
    insert: (t: Table) => query('insert', t),
    update: (t: Table) => query('update', t),
    transaction: (fn: (tx: unknown) => unknown) => fn(db),
  };
  return { db };
});

const requireStaff = vi.hoisted(() => vi.fn());
vi.mock('@/lib/staff/session', () => ({ requireStaff: () => requireStaff() }));
const sendUpdateEmail = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => true));
vi.mock('@/lib/email', () => ({ sendUpdateEmail }));
vi.mock('@/lib/whatsapp', () => ({ sendWhatsAppMessage: vi.fn(async () => ({ success: true })) }));
const cookie = vi.hoisted(() => ({ token: '' }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => (cookie.token ? { value: cookie.token } : undefined) }) }));

const NOW = new Date('2026-11-30T09:00:00Z');
const SECRET_NOTE = 'Internal only: chase the director';

function person(role: string, extra: Row = {}) {
  const id = randomUUID();
  const row = { id, role, full_name: role, email: `${id}@test.example`, account_status: 'active', disabled_at: null, email_alerts_enabled: true, ...extra };
  rowsOf(users).push(row);
  return row;
}
function companyRow(owner: Row, assigned: Row | null, extra: Row = {}) {
  const row = {
    id: randomUUID(),
    user_id: owner.id,
    company_name: 'Acme',
    status: 'onboarding',
    stage: 'documents_under_review',
    stage_changed_at: new Date('2026-11-20T00:00:00Z'),
    assigned_to: assigned?.id ?? null,
    estimated_completion_at: null,
    estimate_updated_at: null,
    official_kyc_completed: false,
    ...extra,
  };
  rowsOf(companies).push(row);
  return row;
}
const add = (table: Table, row: Row) => {
  const full = { id: randomUUID(), created_at: NOW, ...row };
  rowsOf(table).push(full);
  return full;
};
const task = (extra: Row) =>
  add(tasks, { kind: 'general', title: 'Call the client', notes: null, company_id: null, user_id: null, lead_id: null, owner_id: null, created_by: null, due_at: new Date('2026-11-28T23:59:59Z'), done_at: null, dedupe_key: null, ...extra });

let boss: Row, va: Row, otherVa: Row, marketing: Row, client: Row, mine: Row, theirs: Row;
const session = (p: Row) => ({ userId: p.id, dbRole: p.role, role: p.role, name: p.full_name, needsEnrolment: false }) as StaffSession;
const signIn = (p: Row | null) => requireStaff.mockResolvedValue(p ? session(p) : null);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  tables.clear();
  cookie.token = '';
  requireStaff.mockReset();
  sendUpdateEmail.mockClear();
  boss = person('super_admin');
  va = person('incorporation_va');
  otherVa = person('incorporation_va');
  marketing = person('marketing_va');
  client = person('client');
  mine = companyRow(client, va, { company_name: 'Mine Ltd' });
  theirs = companyRow(client, otherVa, { company_name: 'Theirs Ltd' });
});
afterEach(() => vi.useRealTimers());

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const request = (body: unknown, method = 'POST') => new NextRequest('http://localhost/x', { method, body: JSON.stringify(body) });
async function note(body: Row, id = client.id) {
  const { POST } = await import('@/app/api/admin/clients/[id]/notes/route');
  return POST(request(body), params(id));
}

describe('internal notes', () => {
  it('refuses a signed-in client and an anonymous caller (real staff session check)', async () => {
    const real = await vi.importActual<typeof import('@/lib/staff/session')>('@/lib/staff/session');
    const { generateToken } = await import('@/lib/auth');
    requireStaff.mockImplementation(() => real.requireStaff());
    expect((await note({ body: SECRET_NOTE })).status).toBe(401);
    rowsOf(users).splice(0, rowsOf(users).length, client);
    cookie.token = await generateToken({ userId: client.id, email: client.email, role: 'client', mfa: true, loginAt: NOW.getTime() / 1000 } as never);
    expect((await note({ body: SECRET_NOTE })).status).toBe(401);
    expect(rowsOf(clientNotes)).toHaveLength(0);
  });

  it('saves a staff note without copying its words into the audit log or messaging the client', async () => {
    signIn(va);
    expect((await note({ body: SECRET_NOTE, companyId: mine.id })).status).toBe(200);
    expect(rowsOf(clientNotes)[0]).toMatchObject({ user_id: client.id, company_id: mine.id, author_id: va.id, body: SECRET_NOTE });
    expect(rowsOf(auditEvents)[0]).toMatchObject({ action: 'note.added', entity_id: client.id });
    expect(JSON.stringify(rowsOf(auditEvents))).not.toContain(SECRET_NOTE);
    expect(rowsOf(notifications)).toHaveLength(0);
  });

  it('holds a VA to assigned clients and companies, and gives marketing nothing', async () => {
    signIn(va);
    expect((await note({ body: 'x', companyId: theirs.id })).status).toBe(404);
    signIn(person('incorporation_va'));
    expect((await note({ body: 'x' })).status).toBe(404);
    signIn(marketing);
    expect((await note({ body: 'x' })).status).toBe(404);
    signIn(boss);
    expect((await note({ body: '   ' })).status).toBe(400);
    expect(rowsOf(clientNotes)).toHaveLength(0);
  });

  it('is read by staff code only: no client page or client API touches the table', () => {
    const src = path.resolve(__dirname, '..', 'src');
    const files = (readdirSync(src, { recursive: true }) as string[]).map((f) => f.replace(/\\/g, '/')).filter((f) => /\.tsx?$/.test(f));
    const using = (pattern: RegExp) => files.filter((f) => pattern.test(readFileSync(path.join(src, f), 'utf8'))).sort();
    expect(using(/clientNotes|client_notes/)).toEqual([
      'app/api/admin/clients/[id]/notes/route.ts',
      'lib/account/delete.ts', // erases them when the client deletes the account; never returns them
      'lib/db/schema.ts',
      'lib/staff/client-record.ts',
    ]);
    for (const f of using(/staff\/client-record/)) expect(f).toMatch(/^app\/(api\/)?admin\//);
  });
});

describe('client record', () => {
  beforeEach(() => {
    for (const c of [mine, theirs]) {
      add(orders, { user_id: client.id, company_id: c.id });
      add(documents, { user_id: client.id, company_id: c.id });
      add(notifications, { user_id: client.id, link_url: `/dashboard?company=${c.id}`, dedupe_key: null });
      add(clientNotes, { user_id: client.id, company_id: c.id, body: c.company_name });
      task({ company_id: c.id, user_id: client.id });
      add(auditEvents, { company_id: c.id, entity_id: c.id, action: 'stage.changed' });
    }
    add(documents, { user_id: client.id, company_id: null });
    add(clientNotes, { user_id: client.id, company_id: null, body: 'about the person' });
    companyRow(client, va, { status: 'lead' });
  });

  it('shows a Super Admin every paid company and everything attached', async () => {
    const r = (await loadClientRecord(session(boss), client.id))!;
    expect(r.companies.map((c) => c.id).sort()).toEqual([mine.id, theirs.id].sort());
    expect([r.orders, r.documents, r.messages, r.notes, r.tasks, r.events].map((x) => x.length)).toEqual([2, 3, 2, 3, 2, 2]);
  });

  it('shows a VA only the assigned company', async () => {
    const r = (await loadClientRecord(session(va), client.id))!;
    expect(r.companies.map((c) => c.id)).toEqual([mine.id]);
    expect([r.orders, r.documents, r.messages, r.tasks, r.events].map((x) => x.length)).toEqual([1, 1, 1, 1, 1]);
    expect(r.notes.map((n) => n.body).sort()).toEqual(['Mine Ltd', 'about the person']);
  });

  it('is not there for an unassigned VA or for marketing', async () => {
    expect(await loadClientRecord(session(person('incorporation_va')), client.id)).toBeNull();
    expect(await loadClientRecord(session(marketing), client.id)).toBeNull();
  });

  it('dates the milestones from the stage history', () => {
    const at = new Date('2026-11-20T00:00:00Z');
    const steps = milestonesFor({ id: 'c', stage: 'documents_under_review' }, [
      { company_id: 'c', action: 'stage.changed', details: { to: 'documents_under_review' }, created_at: at },
    ]);
    expect(steps.slice(0, 3).map((s) => [s.state, s.at])).toEqual([['done', null], ['current', at], ['pending', null]]);
  });
});

describe('tasks', () => {
  const create = async (body: Row) => {
    const { POST } = await import('@/app/api/admin/tasks/route');
    return POST(request({ title: 'Call the client', dueDate: '2026-12-02', ...body }));
  };
  const patch = async (id: string, body: Row) => {
    const { PATCH } = await import('@/app/api/admin/tasks/[id]/route');
    return PATCH(request(body, 'PATCH'), params(id));
  };

  it('lets a VA see only tasks about assigned clients, whatever their kind', () => {
    const assigned = { companyIds: new Set(['c1']), clientIds: new Set(['u1']) };
    const see = (t: Row) =>
      canSeeTask('incorporation_va', 'va', { company_id: null, user_id: null, lead_id: null, owner_id: null, created_by: null, ...t }, assigned);
    expect(see({ company_id: 'c1' })).toBe(true);
    expect(see({ user_id: 'u1' })).toBe(true);
    // Owning a task does not open a client who is not assigned.
    expect(see({ company_id: 'c2', user_id: 'u1', owner_id: 'va' })).toBe(false);
    expect(see({ lead_id: 'l1', owner_id: 'va' })).toBe(false);
    expect(see({ owner_id: 'va' })).toBe(true);
    expect(see({})).toBe(false);
  });

  it('names the kinds other features insert and keeps the task screen from marketing', () => {
    for (const kind of ['booking', 'renewal_request', 'import_review']) expect(TASK_KIND_LABEL).toHaveProperty(kind);
    const links = (role: string) => itemsFor(role).map((i) => i.href);
    expect(links('incorporation_va')).toContain('/admin/tasks');
    expect(links('marketing_va')).not.toContain('/admin/tasks');
  });

  it('records an owner and a due date, due at the end of that day', async () => {
    signIn(boss);
    expect((await create({ companyId: mine.id, ownerId: va.id })).status).toBe(200);
    expect(rowsOf(tasks)[0]).toMatchObject({ company_id: mine.id, user_id: client.id, owner_id: va.id, due_at: new Date('2026-12-02T23:59:59.999Z') });
    expect(rowsOf(auditEvents)[0]).toMatchObject({ action: 'task.created', company_id: mine.id });
    expect(parseDueDate('2026-02-31', NOW)).toBeNull();
  });

  it('rejects a missing due date, an owner who cannot see the client, and a VA outside their clients', async () => {
    signIn(boss);
    expect((await create({ dueDate: '' })).status).toBe(400);
    expect((await create({ companyId: mine.id, ownerId: otherVa.id })).status).toBe(409);
    expect((await create({ companyId: mine.id, ownerId: client.id })).status).toBe(409);
    signIn(va);
    expect((await create({ companyId: theirs.id })).status).toBe(404);
    signIn(marketing);
    expect((await create({})).status).toBe(403);
    signIn(null);
    expect((await create({})).status).toBe(401);
    expect(rowsOf(tasks)).toHaveLength(0);
  });

  it('marks a task done, and hides other clients\' tasks from a VA', async () => {
    const own = task({ company_id: mine.id });
    const other = task({ company_id: theirs.id, kind: 'booking' });
    signIn(va);
    expect((await patch(other.id, { done: true })).status).toBe(404);
    expect((await patch(own.id, { done: true })).status).toBe(200);
    expect(rowsOf(tasks).map((t) => !!t.done_at)).toEqual([true, false]);
  });
});

describe('overdue task alerts', () => {
  const alerts = () => rowsOf(notifications);

  it('alerts the owner once per task per day, and again the next day', async () => {
    task({ company_id: mine.id, owner_id: va.id });
    expect(await runTaskAlerts(NOW)).toMatchObject({ due: 1, sent: 1 });
    expect(await runTaskAlerts(new Date('2026-11-30T23:00:00Z'))).toMatchObject({ sent: 0, alreadySent: 1 });
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0].user_id).toBe(va.id);
    expect(sendUpdateEmail).toHaveBeenCalledTimes(1);
    await runTaskAlerts(new Date('2026-12-01T06:00:00Z'));
    expect(alerts()).toHaveLength(2);
  });

  it('sends nothing for a finished task or one not yet due', async () => {
    task({ owner_id: va.id, done_at: NOW });
    task({ owner_id: va.id, due_at: new Date('2026-11-30T23:59:59Z') });
    task({ owner_id: va.id, due_at: null });
    expect(await runTaskAlerts(NOW)).toMatchObject({ due: 0, sent: 0 });
    expect(alerts()).toHaveLength(0);
  });

  it('falls back to the assigned staff member, then a supervisor, and never writes to a client', async () => {
    task({ company_id: mine.id });
    task({ company_id: theirs.id, owner_id: va.id }); // this VA may no longer see it
    task({ user_id: client.id, owner_id: client.id, kind: 'booking' });
    await runTaskAlerts(NOW);
    expect(alerts().map((n) => n.user_id)).toEqual([va.id, otherVa.id, boss.id]);
  });
});

describe('failed messages', () => {
  it('has a dashboard card that leads to the list', () => {
    const page = readFileSync(path.resolve(__dirname, '../src/app/admin/dashboard/page.tsx'), 'utf8');
    expect(page).toMatch(/'Messages failed', n: counts\.messagesFailed, href: '\/admin\/messages\/failed'/);
  });

  it('gives a VA only failures about assigned companies', async () => {
    for (const c of [mine, theirs]) add(notifications, { user_id: client.id, link_url: `/dashboard?company=${c.id}`, dedupe_key: null, email_status: 'failed' });
    expect(await failedMessages(session(boss))).toHaveLength(2);
    // The stand-in database does not filter companies by assignee, so this also proves the check in code.
    expect((await failedMessages(session(va))).map((r) => r.company?.id)).toEqual([mine.id]);
    expect(await failedMessages(session(marketing))).toEqual([]);
  });
});

describe('estimated completion date', () => {
  const estimate = async (date: unknown, id = mine.id) => {
    const { POST } = await import('@/app/api/admin/companies/[id]/estimate/route');
    return POST(request({ date }), params(id));
  };

  beforeEach(() => {
    rowsOf(companies).splice(0, rowsOf(companies).length, mine);
  });

  it('tells the client once per change, and not at all when nothing changed', async () => {
    signIn(va);
    expect(await (await estimate('2027-01-15')).json()).toEqual({ changed: true });
    expect(await (await estimate('2027-01-15')).json()).toEqual({ changed: false });
    expect(rowsOf(notifications)).toHaveLength(1);
    expect(rowsOf(notifications)[0]).toMatchObject({ user_id: client.id, title: 'Estimated completion date updated' });
    expect(sendUpdateEmail).toHaveBeenCalledTimes(1);
    expect(rowsOf(companies)[0].estimated_completion_at).toEqual(new Date('2027-01-15T00:00:00Z'));

    vi.setSystemTime(new Date('2026-12-01T09:00:00Z'));
    await estimate('2027-02-01');
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
    await estimate(null);
    expect(rowsOf(notifications)).toHaveLength(3);
    expect(rowsOf(notifications)[1].message).toContain('It was 15 Jan 2027');
    expect(rowsOf(auditEvents).map((e) => e.action)).toEqual(['estimate.changed', 'estimate.changed', 'estimate.changed']);
  });

  it('refuses past dates, finished applications and people without access', async () => {
    signIn(va);
    expect((await estimate('2026-11-29')).status).toBe(400);
    expect((await estimate('soon')).status).toBe(400);
    signIn(otherVa);
    expect((await estimate('2027-01-15')).status).toBe(404);
    signIn(null);
    expect((await estimate('2027-01-15')).status).toBe(401);
    signIn(boss);
    rowsOf(companies)[0].stage = 'documents_delivered';
    expect((await estimate('2027-01-15')).status).toBe(409);
    expect(rowsOf(notifications)).toHaveLength(0);
  });

  it('shows the client the estimate and the latest update', () => {
    vi.stubGlobal('React', React); // this vitest setup compiles .tsx with the classic JSX runtime
    const html = renderToStaticMarkup(
      React.createElement(ProgressEstimate, {
        company: {
          stage: 'documents_under_review',
          estimated_completion_at: new Date('2027-01-15T00:00:00Z'),
          estimate_updated_at: new Date('2026-11-30T00:00:00Z'),
          stage_changed_at: new Date('2026-11-20T00:00:00Z'),
        },
      }),
    );
    expect(html).toContain('15 Jan 2027');
    expect(html).toContain('it can change');
    expect(html).toContain('30 Nov 2026');
  });
});

describe('official identity check', () => {
  const kyc = async (body: Row) => {
    const { POST } = await import('@/app/api/admin/companies/[id]/kyc/route');
    return POST(request(body), params(mine.id));
  };

  beforeEach(() => {
    rowsOf(companies).splice(0, rowsOf(companies).length, mine);
  });

  it('records the result once, tells the client once, and needs a reason to reopen', async () => {
    signIn(va);
    await kyc({ completed: true, reference: 'REF-1' });
    await kyc({ completed: true });
    expect(rowsOf(companies)[0]).toMatchObject({ official_kyc_completed: true, official_kyc_reference: 'REF-1' });
    expect(rowsOf(notifications)).toHaveLength(1);
    expect((await kyc({ completed: false })).status).toBe(400);
    expect((await kyc({ completed: false, reason: 'Entered on the wrong company' })).status).toBe(200);
    expect(rowsOf(companies)[0].official_kyc_completed).toBe(false);
    expect(rowsOf(notifications)).toHaveLength(1);
  });

  it('is closed to people who may not review this client', async () => {
    for (const who of [otherVa, marketing]) {
      signIn(who);
      expect((await kyc({ completed: true })).status).toBe(404);
    }
    signIn(null);
    expect((await kyc({ completed: true })).status).toBe(401);
    expect(rowsOf(companies)[0].official_kyc_completed).toBe(false);
  });
});
