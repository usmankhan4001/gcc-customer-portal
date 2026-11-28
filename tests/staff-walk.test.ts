/**
 * Acceptance criteria 3 and 8: an assigned VA takes one application from Order confirmed to Documents delivered,
 * every gate holds, nobody else gets in, and the audit log shows who did what. Plus the staff session rules.
 * The real route handlers run against a small in-memory stand-in for the database; R2 and messaging are mocked.
 */
import { randomUUID } from 'node:crypto';
import { Column, getTableName, is, type SQL, type Table } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashPassword, verifyToken } from '@/lib/auth';
import { auditEvents, companies, documentAccessLog, documents, users } from '@/lib/db/schema';
import { encryptSecret, generateTotpSecret, totpCode } from '@/lib/staff/totp';

type Row = Record<string, any>;
const tables = vi.hoisted(() => new Map<string, Record<string, any>[]>());
const jar = vi.hoisted(() => ({ token: '' }));
const presign = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => 'https://files.example/signed'));
const stored = vi.hoisted(() => new Map<string, { size: number; contentType: string }>());
const notify = vi.hoisted(() => vi.fn(async (..._args: any[]) => null));

const rowsOf = (t: Table): Row[] => {
  const name = getTableName(t);
  if (!tables.has(name)) tables.set(name, []);
  return tables.get(name)!;
};

vi.mock('@/lib/db', () => {
  const dialect = new PgDialect();
  const CONDITION = /"\w+"\."(\w+)" (?:(=) \$(\d+)|(is null)|in \(([^)]*)\))/g;
  const matches = (row: Row, where?: SQL) => {
    if (!where) return true;
    const { sql, params } = dialect.sqlToQuery(where);
    const param = (n: string) => params[Number(n.replace('$', '')) - 1];
    const results = [...sql.matchAll(CONDITION)].map(([, column, eq, n, isNull, list]) =>
      eq ? row[column] === param(n) : isNull ? row[column] == null : list.split(', ').some((p) => row[column] === param(p)),
    );
    if (!results.length) throw new Error(`fake db cannot evaluate: ${sql}`);
    return sql.includes(' or ') ? results.some(Boolean) : results.every(Boolean);
  };
  const query = (kind: 'select' | 'insert' | 'update', table?: Table, projection?: Row) => {
    let where: SQL | undefined;
    let values: any;
    const project = (found: Row[]) => {
      if (!projection) return found.map((r) => ({ ...r }));
      const entries = Object.entries(projection);
      if (!entries.every(([, c]) => is(c, Column))) return [{ [entries[0][0]]: found.length }]; // count()
      return found.map((r) => Object.fromEntries(entries.map(([k, c]) => [k, r[(c as Column).name]])));
    };
    const run = () => {
      const all = rowsOf(table!);
      if (kind === 'insert') {
        const added = [values].flat().map((v: Row) => ({ id: randomUUID(), created_at: new Date(), ...v }));
        all.push(...added);
        return project(added);
      }
      const found = all.filter((r) => matches(r, where));
      if (kind === 'update') found.forEach((r) => Object.assign(r, values));
      return project(found);
    };
    const q: any = {
      from: (t: Table) => ((table = t), q),
      where: (w: SQL) => ((where = w), q),
      set: (v: Row) => ((values = v), q),
      values: (v: Row) => ((values = v), q),
      returning: (p?: Row) => ((projection = p), q),
      limit: () => q,
      orderBy: () => q,
      for: () => q,
      then: (ok: any, fail: any) => Promise.resolve().then(run).then(ok, fail),
    };
    return q;
  };
  const db = {
    select: (p?: Row) => query('select', undefined, p),
    insert: (t: Table) => query('insert', t),
    update: (t: Table) => query('update', t),
    transaction: (fn: (tx: unknown) => unknown) => fn(db), // no rollback: these tests never rely on one
  };
  return { db };
});
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => (jar.token ? { value: jar.token } : undefined),
    set: (_name: string, value: string) => (jar.token = value),
  }),
}));
vi.mock('@/lib/r2', () => ({
  getPresignedDownloadUrl: presign,
  getPresignedUploadUrl: async () => 'https://files.example/upload',
  getFileInfo: async (key: string) => stored.get(key) ?? null,
}));
vi.mock('@/lib/notify/send', () => ({ queueClientMessage: notify, deliverClientMessage: vi.fn() }));

const PASSWORD = 'test-password-1';
const secret = generateTotpSecret();
const passwordHash = hashPassword(PASSWORD);

function person(role: string, extra: Row = {}) {
  const id = randomUUID();
  const row = {
    id,
    email: `${id}@test.example`,
    whatsapp_number: `+${id}`,
    full_name: role,
    password_hash: passwordHash,
    role,
    account_status: 'active',
    disabled_at: null,
    totp_enabled: role !== 'client',
    totp_secret: role !== 'client' ? encryptSecret(secret) : null,
    ...extra,
  };
  rowsOf(users).push(row);
  return row;
}

function document(owner: Row, company: Row, category: string, extra: Row = {}) {
  const row = {
    id: randomUUID(),
    user_id: owner.id,
    company_id: company.id,
    file_name: `${category}.pdf`,
    r2_key: `k/${category}`,
    category,
    kind: 'client_upload',
    status: 'active',
    review_status: 'uploaded',
    requirement_key: null,
    ...extra,
  };
  rowsOf(documents).push(row);
  return row;
}

let boss: Row, va: Row, otherVa: Row, marketing: Row, relations: Row, ops: Row, client: Row, company: Row;
let ip = 0;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  tables.clear();
  jar.token = '';
  presign.mockClear();
  notify.mockClear();
  stored.clear();
  boss = person('super_admin');
  va = person('incorporation_va');
  otherVa = person('incorporation_va');
  marketing = person('marketing_va');
  relations = person('client_relations');
  ops = person('operations');
  client = person('client');
  company = { id: randomUUID(), user_id: client.id, company_name: 'Walk Test', jurisdiction: 'uae', stage: 'order_confirmed', status: 'onboarding', assigned_to: va.id };
  rowsOf(companies).push(company);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);
const request = (body?: unknown, method = 'POST') =>
  new NextRequest('http://localhost/api', {
    method,
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${++ip}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const at = (id: string) => ({ params: Promise.resolve({ id }) });
const answer = async (res: Response) => ({ status: res.status, body: await res.json() });

async function login(who: Row, body: Row = {}) {
  const { POST } = await import('@/app/api/auth/login/route');
  return answer(await POST(request({ identifier: who.email, password: PASSWORD, portal: 'staff', code: totpCode(secret), ...body })));
}
/** Sign in for real and return the session cookie. */
async function session(who: Row) {
  jar.token = '';
  const res = await login(who);
  expect(res.status).toBe(200);
  return jar.token;
}
const move = async (to: string, input: Row = {}) => {
  const { POST } = await import('@/app/api/admin/companies/[id]/stage/route');
  return answer(await POST(request({ action: 'move', to, input }), at(company.id)));
};
const view = async (doc: Row) => {
  const { GET } = await import('@/app/api/admin/documents/[id]/view/route');
  return answer(await GET(request(undefined, 'GET'), at(doc.id)));
};
const review = async (doc: Row, decision: string, reason?: string) => {
  const { POST } = await import('@/app/api/admin/documents/[id]/review/route');
  return answer(await POST(request({ decision, reason }), at(doc.id)));
};
const audit = () => rowsOf(auditEvents);
const deliverable = async (body: Row) => {
  const { POST } = await import('@/app/api/admin/companies/[id]/deliverables/route');
  return answer(await POST(request({ category: 'certificate_of_incorporation', fileName: 'Certificate of Inc.pdf', ...body }), at(company.id)));
};
const bank = async (body: Row) => {
  later(1);
  const { POST } = await import('@/app/api/admin/companies/[id]/bank/route');
  return answer(await POST(request(body), at(company.id)));
};
const refused = async (result: Promise<{ status: number; body: any }>, status: number, code?: string) => {
  const before = audit().length;
  const res = await result;
  expect([res.status, code ? res.body.code : undefined]).toEqual([status, code]);
  expect(audit()).toHaveLength(before);
};

describe('an assigned VA walks an application to Documents delivered', () => {
  it('passes each gate only once its fact exists, and logs every step', async () => {
    const vaToken = await session(va);
    expect(audit().at(-1)).toMatchObject({ action: 'staff.signed_in', actor_id: va.id });

    await refused(move('documents_under_review'), 409, 'no_documents');
    const passport = document(client, company, 'passport');
    const address = document(client, company, 'proof_of_address');
    expect((await move('documents_under_review')).status).toBe(200);

    // Passport: a one-minute view-only link, one audit row per view.
    expect((await view(passport)).status).toBe(200);
    expect(presign).toHaveBeenLastCalledWith(passport.r2_key, 60, 'inline');
    expect(audit().at(-1)).toMatchObject({ action: 'document.viewed', actor_id: va.id, entity_id: passport.id, company_id: company.id });
    expect(rowsOf(documentAccessLog)).toHaveLength(1);

    await refused(review(address, 'reject'), 400);
    expect((await review(address, 'reject', 'Older than three months')).status).toBe(200);
    expect((await review(passport, 'accept')).status).toBe(200);

    await refused(move('name_approved', { finalName: 'Skip LLC' }), 409, 'skipped');
    await refused(move('kyc_pending'), 409, 'kyc_link_required');
    expect((await move('kyc_pending', { link: 'https://kyc.example/1' })).status).toBe(200);
    await refused(move('name_approved'), 409, 'name_required');
    expect((await move('name_approved', { finalName: 'Walk Test FZ-LLC' })).status).toBe(200);
    await refused(move('signatures_pending'), 409, 'signing_link_required');
    expect((await move('signatures_pending', { link: 'https://sign.example/1' })).status).toBe(200);
    await refused(move('filed_with_registry'), 409, 'filing_reference_required');
    expect((await move('filed_with_registry', { filingReference: 'F-1' })).status).toBe(200);

    await refused(move('kyc_pending'), 409, 'reason_required'); // backwards
    await refused(move('cancelled', { reason: 'client asked' }), 403, 'forbidden'); // Super Admin only

    await refused(move('incorporated'), 409, 'registration_number_required');
    await refused(move('incorporated', { registrationNumber: 'R-1' }), 409, 'incorporation_date_required');
    const registered = { registrationNumber: 'R-1', incorporationDate: '2026-11-01' };
    await refused(move('incorporated', registered), 409, 'certificate_required');
    // The certificate goes up through the staff upload; nothing is recorded until the file is really stored.
    const start = await deliverable({ action: 'start', mimeType: 'application/pdf' });
    const { key } = start.body;
    expect(key.startsWith(`deliverables/${company.id}/`)).toBe(true);
    await refused(deliverable({ action: 'finish', key }), 409);
    await refused(deliverable({ action: 'finish', key: 'vault/someone-else.pdf' }), 400);
    await refused(move('incorporated', registered), 409, 'certificate_required');
    stored.set(key, { size: 1000, contentType: 'application/pdf' });
    expect((await deliverable({ action: 'finish', key })).status).toBe(200);
    expect(audit().at(-1)).toMatchObject({ action: 'document.uploaded', actor_id: va.id, company_id: company.id });
    await refused(deliverable({ action: 'finish', key }), 409);
    const certificate = rowsOf(documents).at(-1)!;
    expect(certificate).toMatchObject({ kind: 'deliverable', user_id: client.id, uploaded_by: va.id });
    expect((await move('incorporated', registered)).status).toBe(200);

    certificate.status = 'archived';
    await refused(move('documents_delivered'), 409, 'deliverables_required');
    certificate.status = 'active';
    expect((await move('documents_delivered')).status).toBe(200);
    expect(company).toMatchObject({ stage: 'documents_delivered', company_name: 'Walk Test FZ-LLC', registration_number: 'R-1' });

    // Nobody else's client.
    for (const outsider of [otherVa, marketing]) {
      await session(outsider);
      await refused(move('incorporated', { reason: 'not mine' }), 404);
      await refused(view(passport), 404);
      await refused(review(passport, 'accept'), 404);
      await refused(deliverable({ action: 'start', mimeType: 'application/pdf' }), 404);
      await refused(bank({ action: 'move', to: 'prepared' }), 404);
    }
    // Client Relations may not undo what it may not set.
    await session(relations);
    await refused(move('incorporated', { reason: 'undo delivery' }), 403, 'forbidden');
    jar.token = vaToken;
    expect((await view(passport)).status).toBe(200);

    expect(audit().filter((a) => a.action === 'stage.changed').map((a) => [a.actor_id, a.details.from, a.details.to])).toEqual(
      [
        'order_confirmed',
        'documents_under_review',
        'kyc_pending',
        'name_approved',
        'signatures_pending',
        'filed_with_registry',
        'incorporated',
        'documents_delivered',
      ].flatMap((from, i, all) => (all[i + 1] ? [[va.id, from, all[i + 1]]] : [])),
    );
    expect(audit().filter((a) => a.action !== 'stage.changed' && a.actor_id === va.id).map((a) => a.action)).toEqual([
      'staff.signed_in',
      'document.viewed',
      'document.rejected',
      'document.accepted',
      'document.uploaded',
      'document.viewed',
    ]);
  });
});

describe('bank stages', () => {
  const titles = () => notify.mock.calls.map((c) => c[2].title);

  it('need the Operations checks before submission, and tell the client once per step', async () => {
    company.package_key = 'hire_ubo';
    const vaToken = await session(va);
    await refused(bank({ action: 'move', to: 'submitted_to_provider' }), 409, 'skipped');
    expect((await bank({ action: 'move', to: 'prepared' })).status).toBe(200);
    await refused(bank({ action: 'move', to: 'submitted_to_provider' }), 409, 'ops_confirmation_required');
    await refused(bank({ action: 'confirm', check: 'ownership' }), 403);

    const opsToken = await session(ops);
    expect((await bank({ action: 'confirm', check: 'ownership' })).status).toBe(200);
    jar.token = vaToken;
    await refused(bank({ action: 'move', to: 'submitted_to_provider' }), 409, 'ops_review_required');
    jar.token = opsToken;
    expect((await bank({ action: 'confirm', check: 'ubo_review' })).status).toBe(200);
    jar.token = vaToken;
    expect(titles()).toEqual([]);
    expect((await bank({ action: 'move', to: 'submitted_to_provider' })).status).toBe(200);
    await refused(bank({ action: 'move', to: 'submitted_to_provider' }), 409, 'same_stage');
    expect(titles()).toEqual(['Bank application submitted']);

    // Going back says nothing to the client, and the old checks no longer count.
    expect((await bank({ action: 'move', to: 'prepared', reason: 'Wrong shareholder' })).status).toBe(200);
    await refused(bank({ action: 'move', to: 'submitted_to_provider' }), 409, 'ops_confirmation_required');
    expect(titles()).toEqual(['Bank application submitted']);
    await refused(bank({ action: 'move', to: 'rejected' }), 409, 'reason_required');
    expect((await bank({ action: 'move', to: 'rejected', reason: 'Provider declined' })).status).toBe(200);
    expect(company).toMatchObject({ bank_stage: 'rejected', bank_rejection_reason: 'Provider declined' });
  });
});

describe('staff sign-in and sessions', () => {
  it('keeps the two sign-ins apart and asks enrolled staff for a code', async () => {
    expect((await login(client, { code: undefined })).status).toBe(403);
    expect((await login(va, { portal: undefined })).body).toMatchObject({ staffLogin: true });
    expect((await login(va, { code: undefined })).body).toMatchObject({ needsCode: true });
    expect((await login(va, { code: '000000' })).status).toBe(401);
    expect(jar.token).toBe('');
    expect((await login(boss, { portal: undefined })).body.home).toBe('/admin/dashboard');
    expect((await login(client, { portal: undefined, code: undefined })).body.home).toBe('/dashboard');
  });

  it('lets an unenrolled person do nothing but set up two-factor, then lets them in', async () => {
    Object.assign(va, { totp_enabled: false, totp_secret: null });
    const res = await login(va, { code: undefined });
    expect(res.body.home).toBe('/admin/security');
    const before = jar.token;
    await refused(move('documents_under_review'), 401);

    const { POST } = await import('@/app/api/staff/totp/route');
    const { body } = await answer(await POST(request({ action: 'start' })));
    expect((await POST(request({ action: 'confirm', code: totpCode(body.secret) }))).status).toBe(200);
    expect(await verifyToken(jar.token)).toMatchObject({ mfa: true });
    await refused(move('documents_under_review'), 409, 'no_documents'); // past authentication
    jar.token = before;
    await refused(move('documents_under_review'), 401); // the password-only session is dead
  });

  it('REQUIRE_STAFF_2FA=false is the only way to switch the requirement off', async () => {
    Object.assign(va, { totp_enabled: false, totp_secret: null });
    await session(va);
    await refused(move('documents_under_review'), 401);
    vi.stubEnv('REQUIRE_STAFF_2FA', 'false');
    await refused(move('documents_under_review'), 409, 'no_documents');
  });

  it('times out after 30 idle minutes; admin activity slides it, up to 12 hours', async () => {
    const { middleware } = await import('@/middleware');
    const call = (token: string) =>
      middleware(new NextRequest('http://localhost/api/admin/leads', { headers: { cookie: `gcc_session=${token}` } }));
    let token = await session(va);
    for (let minutes = 0; minutes < 12 * 60 - 20; minutes += 20) {
      later(20 * 60);
      token = (await call(token)).cookies.get('gcc_session')!.value;
    }
    expect(await verifyToken(token)).not.toBeNull();
    later(21 * 60); // past the daily maximum
    expect(await verifyToken(token)).toBeNull();

    await session(va);
    later(31 * 60);
    await refused(move('documents_under_review'), 401);
  });

  it('disabling ends sessions, and enabling does not bring them back', async () => {
    const vaToken = await session(va);
    const bossToken = await session(boss);
    const { POST } = await import('@/app/api/admin/staff/route');
    later(1);
    expect((await POST(request({ action: 'disable', userId: va.id }))).status).toBe(200);
    jar.token = vaToken;
    await refused(move('documents_under_review'), 401);
    jar.token = bossToken;
    expect((await POST(request({ action: 'enable', userId: va.id }))).status).toBe(200);
    jar.token = vaToken;
    await refused(move('documents_under_review'), 401);
    later(5);
    await session(va);
    await refused(move('documents_under_review'), 409, 'no_documents');
    expect(rowsOf(users)).toContain(va);
  });
});

describe('older routes follow the same rules', () => {
  const pipeline = async (body: Row) => {
    const { PATCH } = await import('@/app/api/admin/pipeline/route');
    return answer(await PATCH(request(body, 'PATCH')));
  };

  it('pipeline: checks the account, cannot jump the stage gates, and is audited', async () => {
    await session(boss);
    await refused(pipeline({ companyId: company.id, status: 'active' }), 409);
    await refused(pipeline({ companyId: company.id, status: 'suspended', assignedTo: marketing.id }), 400);
    expect((await pipeline({ companyId: company.id, status: 'suspended' })).status).toBe(200);
    expect(audit().at(-1)).toMatchObject({ action: 'company.status_changed', actor_id: boss.id });
    boss.account_status = 'disabled';
    await refused(pipeline({ companyId: company.id, status: 'archived' }), 401);
  });

  it('assignment refuses a marketing VA', async () => {
    await session(boss);
    const { POST } = await import('@/app/api/admin/companies/[id]/assign/route');
    await refused(answer(await POST(request({ userId: marketing.id }), at(company.id))), 409);
  });

  it('operations edit document requirements but not prices', async () => {
    await session(ops);
    const { POST } = await import('@/app/api/admin/catalog/route');
    expect((await POST(request({ action: 'addon.create' }))).status).toBe(403);
    expect((await POST(request({ action: 'requirement.create', jurisdiction: 'uae', key: 'visa_copy', label: 'Visa copy', category: 'other' }))).status).toBe(200);
    expect(audit().at(-1)).toMatchObject({ action: 'catalog.requirement_created', actor_id: ops.id });
  });

  it('a marketing VA gets the lead report without contact details', async () => {
    rowsOf((await import('@/lib/db/schema')).leads).push({ id: 'l1', source_tool: 'quiz', email: 'p@x.example', whatsapp_number: '+1', tool_input: { a: 1 } });
    await session(marketing);
    const { GET } = await import('@/app/api/admin/leads/route');
    const { body } = await answer(await GET());
    expect(body.leads[0]).toMatchObject({ source_tool: 'quiz', email: null, whatsapp_number: null });
    expect(body.leads[0]).not.toHaveProperty('tool_input');
  });

  it('client document routes give staff no way around the checks', async () => {
    const passport = document(client, company, 'passport');
    const download = async () => {
      const { GET } = await import('@/app/api/vault/[id]/download/route');
      return answer(await GET(request(undefined, 'GET'), at(passport.id)));
    };
    await session(boss);
    await refused(download(), 404);
    await session(marketing);
    const compliance = await import('@/app/api/companies/[id]/compliance/route');
    expect((await compliance.GET(request(undefined, 'GET'), at(company.id))).status).toBe(404);
    const onboarding = await import('@/app/api/onboarding/complete/route');
    expect((await onboarding.POST(request({ fullName: 'New Name', email: 'new@x.example', password: 'another-pass' }))).status).toBe(403);
    expect(marketing.password_hash).toBe(passwordHash);
    jar.token = '';
    await login(client, { portal: undefined, code: undefined });
    expect((await download()).status).toBe(200);
    expect(audit().at(-1)).toMatchObject({ action: 'document.downloaded', actor_id: client.id });
  });
});
