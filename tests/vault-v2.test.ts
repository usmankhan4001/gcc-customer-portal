/**
 * Spec 023: two-step uploads, share links, tier limits, bank-ready packs, expiry dates and renewal requests.
 * The real route handlers run against a small in-memory database; storage and the session are stubbed.
 */
import { randomUUID } from 'node:crypto';
import { getTableName, is, SQL, type Table } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { auditEvents, companies, documentAccessLog, documents, documentVersions, shareableLinks, tasks, users } from '@/lib/db/schema';
import { hashShareToken, lockerLimits, parseExpiry } from '@/lib/vault/rules';

type Row = Record<string, any>;
const tables = vi.hoisted(() => new Map<string, Record<string, any>[]>());
const me = vi.hoisted(() => ({ userId: '' }));
const stored = vi.hoisted(() => new Map<string, { size: number; contentType: string }>());
const storage = vi.hoisted(() => ({ configured: true }));

const rowsOf = (t: Table): Row[] => {
  const name = getTableName(t);
  if (!tables.has(name)) tables.set(name, []);
  return tables.get(name)!;
};

vi.mock('@/lib/db', () => {
  const dialect = new PgDialect();
  const CONDITION = /"\w+"\."(\w+)" (?:(=|<>) \$(\d+)|(not )?in \(([^)]*)\))/g;
  const matches = (row: Row, where?: SQL) => {
    if (!where) return true;
    const { sql, params } = dialect.sqlToQuery(where);
    const param = (n: string) => params[Number(n.trim().replace('$', '')) - 1];
    const found = [...sql.matchAll(CONDITION)];
    if (!found.length || sql.includes(' or ')) throw new Error(`fake db cannot evaluate: ${sql}`);
    return found.every(([, column, op, n, not, list]) => {
      if (op) return (row[column] === param(n)) === (op === '=');
      return list.split(',').some((p) => row[column] === param(p)) !== Boolean(not);
    });
  };
  const DEFAULTS: Record<string, Row> = {
    shareable_links: { revoked: false, access_count: 0 },
    documents: { kind: 'client_upload', status: 'active', review_status: 'uploaded' },
  };
  const query = (kind: 'select' | 'insert' | 'update', table?: Table, projection?: Row) => {
    let where: SQL | undefined;
    let values: any;
    let skipConflicts = false;
    const project = (found: Row[]) => {
      if (projection && 'held' in projection) return [{ held: found.length }]; // count()
      if (!projection) return found.map((r) => ({ ...r }));
      const columns = Object.entries(projection) as [string, { name: string }][];
      return found.map((r) => Object.fromEntries(columns.map(([k, c]) => [k, r[c.name]])));
    };
    const run = () => {
      const all = rowsOf(table!);
      if (kind === 'insert') {
        if (skipConflicts && all.some((r) => r.dedupe_key === values.dedupe_key)) return [];
        const row = { id: randomUUID(), created_at: new Date(), ...DEFAULTS[getTableName(table!)], ...values };
        all.push(row);
        return project([row]);
      }
      const found = all.filter((r) => matches(r, where));
      if (kind === 'update') {
        // The only SQL expression written is "access_count + 1".
        for (const r of found) for (const [k, v] of Object.entries(values)) r[k] = is(v, SQL) ? r[k] + 1 : v;
      }
      return project(found);
    };
    const q: any = {
      from: (t: Table) => ((table = t), q),
      where: (w: SQL) => ((where = w), q),
      set: (v: Row) => ((values = v), q),
      values: (v: Row) => ((values = v), q),
      returning: (p?: Row) => ((projection = p), q),
      onConflictDoNothing: () => ((skipConflicts = true), q),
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
    transaction: (fn: (tx: unknown) => unknown) => fn(db),
  };
  return { db };
});
vi.mock('@/lib/session', () => ({
  getServerSession: async () => (me.userId ? { userId: me.userId, email: 'c@example.test', role: 'client' } : null),
}));
vi.mock('@/lib/r2', () => ({
  storageConfigured: () => storage.configured,
  getPresignedUploadUrl: async (key: string) => `https://storage.test/put/${key}`,
  getPresignedDownloadUrl: async (key: string) => `https://storage.test/get/${key}`,
  getFileInfo: async (key: string) => stored.get(key) ?? null,
}));

const OWNER = randomUUID();
const OTHER = randomUUID();
const COMPANY = randomUUID();

function doc(extra: Row = {}) {
  const id = randomUUID();
  const row = {
    id,
    user_id: OWNER,
    company_id: COMPANY,
    file_name: `${id}.pdf`,
    r2_key: `vault/${OWNER}/2026/11/${id}.pdf`,
    category: 'other',
    kind: 'client_upload',
    status: 'active',
    expiry_date: null,
    ...extra,
  };
  rowsOf(documents).push(row);
  return row;
}
const paidCompany = (extra: Row = {}) =>
  rowsOf(companies).push({ id: COMPANY, user_id: OWNER, status: 'active', stage: 'incorporated', assigned_to: 'va1', ...extra });

let caller = 0;
const request = (body?: unknown, method = 'POST') =>
  new Request('http://localhost/api', {
    method,
    headers: { 'cf-connecting-ip': `10.0.0.${caller}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  }) as never;
const at = (id: string) => ({ params: Promise.resolve({ id }) });
const answer = async (res: Response) => ({ status: res.status, body: await res.json() });

const file = { category: 'trade_license', file_name: 'licence.pdf', file_size: 100, mime_type: 'application/pdf', two_step: true };
const presign = async (extra: Row = {}) =>
  answer(await (await import('@/app/api/vault/presign/route')).POST(request({ ...file, ...extra })));
const confirm = async (key: string, extra: Row = {}) =>
  answer(await (await import('@/app/api/vault/confirm/route')).POST(request({ ...file, r2_key: key, ...extra })));
/** The whole browser flow: link, file lands in storage, save. */
async function upload(extra: Row = {}) {
  const link = await presign(extra);
  if (link.status !== 200) return link;
  stored.set(link.body.r2_key, { size: 100, contentType: 'application/pdf' });
  return confirm(link.body.r2_key, extra);
}
const share = async (body: Row) => answer(await (await import('@/app/api/vault/share/route')).POST(request(body)));
const open = async (token: string, password?: string) =>
  answer(await (await import('@/app/api/vault/share/open/route')).POST(request({ token, password })));
const revoke = async (id: string) =>
  answer(await (await import('@/app/api/vault/share/[id]/route')).DELETE(request(undefined, 'DELETE'), at(id)));
const tokenOf = (url: string) => url.split('/').pop()!;
const refusals = () => rowsOf(documentAccessLog).filter((r) => r.action === 'refused');

beforeEach(() => {
  tables.clear();
  stored.clear();
  storage.configured = true;
  me.userId = OWNER;
  caller++;
  vi.unstubAllEnvs();
  rowsOf(users).push({ id: OWNER }, { id: OTHER });
});

describe('uploads', () => {
  it('refuse the wrong type, size, category or date, and signed-out or out-of-date pages', async () => {
    for (const mime_type of ['text/html', 'application/x-msdownload', 'application/octet-stream', 'image/svg+xml']) {
      expect((await presign({ mime_type })).status).toBe(400);
    }
    for (const file_size of [0, -1, 1.5, '100', 25 * 1024 * 1024 + 1]) expect((await presign({ file_size })).status).toBe(400);
    expect((await presign({ category: 'anything' })).status).toBe(400);
    expect((await presign({ expiry_date: '2027-02-30' })).status).toBe(400);
    expect((await presign({ two_step: undefined })).body.error).toContain('Refresh');
    me.userId = '';
    expect((await presign()).status).toBe(401);
    expect((await confirm(`vault/${OWNER}/2026/11/a.pdf`)).status).toBe(401);
    expect(rowsOf(documents)).toHaveLength(0);
  });

  it('say so when storage is not set up', async () => {
    storage.configured = false;
    expect(await presign()).toMatchObject({ status: 503 });
  });

  it('save nothing, and hide nothing, until the file is confirmed in storage', async () => {
    paidCompany();
    const old = doc({ category: 'trade_license' });
    const { body } = await presign();
    expect(body.r2_key.startsWith(`vault/${OWNER}/`)).toBe(true);
    expect(rowsOf(documents)).toHaveLength(1);

    expect((await confirm(body.r2_key)).status).toBe(409); // never arrived
    stored.set(body.r2_key, { size: 100, contentType: 'text/html' });
    expect((await confirm(body.r2_key)).status).toBe(409); // not what was allowed
    expect(rowsOf(documents)).toEqual([expect.objectContaining({ id: old.id, status: 'active' })]);
    expect(rowsOf(documentVersions)).toHaveLength(0);
  });

  it('replace the previous version once, however often the save is repeated', async () => {
    paidCompany();
    const old = doc({ category: 'trade_license' });
    const first = await upload({ expiry_date: '2027-06-30' });
    expect(first.status).toBe(200);
    const saved = rowsOf(documents).find((d) => d.id === first.body.document_id)!;
    expect(saved).toMatchObject({ status: 'active', company_id: COMPANY, mime_type: 'application/pdf', file_size_bytes: 100 });
    expect(saved.expiry_date).toEqual(new Date('2027-06-30T00:00:00Z'));
    expect(rowsOf(documents).find((d) => d.id === old.id)!.status).toBe('superseded');
    expect(rowsOf(documentVersions)).toEqual([expect.objectContaining({ document_id: old.id, r2_key: old.r2_key })]);

    expect(await confirm(saved.r2_key)).toEqual(first);
    expect(rowsOf(documents)).toHaveLength(2);
    expect(rowsOf(auditEvents)).toHaveLength(1);
  });

  it("cannot claim another client's file or a staff deliverable", async () => {
    for (const key of [`vault/${OTHER}/2026/11/a.pdf`, `deliverables/${COMPANY}/a.pdf`, `vault/${OWNER}/2026/11/../../a.pdf`]) {
      stored.set(key, { size: 100, contentType: 'application/pdf' });
      expect((await confirm(key)).status).toBe(400);
    }
    expect(rowsOf(documents)).toHaveLength(0);
  });
});

describe('tier limits', () => {
  it('default to 10 documents without packs for free users, unlimited with packs of 20 for clients', () => {
    expect(lockerLimits(false, {})).toEqual({ tier: 'free', maxDocuments: 10, maxPackDocuments: 1 });
    expect(lockerLimits(true, {})).toEqual({ tier: 'client', maxDocuments: null, maxPackDocuments: 20 });
    expect(lockerLimits(false, { LOCKER_FREE_MAX_DOCUMENTS: '3' }).maxDocuments).toBe(3);
    expect(lockerLimits(false, { LOCKER_FREE_MAX_DOCUMENTS: 'lots' }).maxDocuments).toBe(10);
    expect(lockerLimits(true, { LOCKER_CLIENT_MAX_DOCUMENTS: '50', LOCKER_PACK_MAX_DOCUMENTS: '5' })).toMatchObject({
      maxDocuments: 50,
      maxPackDocuments: 5,
    });
  });

  it('stop a free user at the limit, at both steps', async () => {
    vi.stubEnv('LOCKER_FREE_MAX_DOCUMENTS', '1');
    const link = await presign();
    expect((await upload()).status).toBe(200);
    expect(await upload()).toMatchObject({ status: 403 });
    // A link issued while there was room does not get past the limit at the save.
    stored.set(link.body.r2_key, { size: 100, contentType: 'application/pdf' });
    expect((await confirm(link.body.r2_key)).status).toBe(403);
    expect(rowsOf(documents)).toHaveLength(1);
  });

  it('do not count a replacement, a delivered document or an old version', async () => {
    vi.stubEnv('LOCKER_CLIENT_MAX_DOCUMENTS', '1');
    paidCompany();
    doc({ kind: 'deliverable' });
    doc({ status: 'superseded' });
    expect((await upload()).status).toBe(200);
    expect((await upload()).status).toBe(200); // same category: replaces
    expect((await upload({ category: 'bank_document' })).status).toBe(403);
  });

  it('are decided by the database: a refunded or unpaid company is the free tier', async () => {
    vi.stubEnv('LOCKER_FREE_MAX_DOCUMENTS', '0');
    paidCompany({ stage: 'refunded' });
    expect((await upload({ tier: 'client' })).status).toBe(403);
    rowsOf(companies)[0].stage = 'incorporated';
    expect((await upload()).status).toBe(200);
  });
});

describe('share links', () => {
  it('store only a hash, work with the link, and never with the stored value', async () => {
    const d = doc();
    const made = await share({ document_id: d.id });
    const token = tokenOf(made.body.url);
    expect(token).toMatch(/^[0-9a-f]{48}$/);
    const row = rowsOf(shareableLinks)[0];
    expect(row.token).toBe(hashShareToken(token));
    expect(JSON.stringify([...tables.values()])).not.toContain(token);

    expect((await open(token)).body.files).toEqual([{ name: d.file_name, url: `https://storage.test/get/${d.r2_key}` }]);
    expect((await open(row.token)).status).toBe(404);
    expect(row.access_count).toBe(1);
    expect(rowsOf(documentAccessLog)).toEqual([expect.objectContaining({ document_id: d.id, action: 'viewed' })]);
  });

  it('keep working when made before tokens were hashed', async () => {
    const d = doc();
    const token = 'a'.repeat(48);
    rowsOf(shareableLinks).push({
      id: randomUUID(),
      document_id: d.id,
      token,
      expires_at: new Date(Date.now() + 60_000),
      created_by: OWNER,
      revoked: false,
      access_count: 0,
    });
    expect((await open(token)).status).toBe(200);
  });

  it('can be withdrawn by their maker only; withdrawn and expired links give nothing and are logged', async () => {
    const made = await share({ document_id: doc().id });
    const token = tokenOf(made.body.url);
    me.userId = OTHER;
    expect((await revoke(made.body.id)).status).toBe(404);
    expect((await open(token)).status).toBe(200);
    me.userId = OWNER;
    expect((await revoke(made.body.id)).status).toBe(200);
    expect((await open(token)).status).toBe(404);
    expect(refusals()).toHaveLength(1);

    Object.assign(rowsOf(shareableLinks)[0], { revoked: false, expires_at: new Date(Date.now() - 1000) });
    expect((await open(token)).status).toBe(404);
    expect(refusals()).toHaveLength(2);
    expect(rowsOf(auditEvents).map((e) => e.action)).toContain('document.share_revoked');
  });

  it('answer "not found" on the shared page once withdrawn', async () => {
    const made = await share({ document_id: doc().id });
    await revoke(made.body.id);
    const { findShareLink } = await import('@/lib/vault/share');
    expect(await findShareLink(tokenOf(made.body.url))).toMatchObject({ state: 'revoked' });
    expect(await findShareLink('b'.repeat(48))).toBeNull();
  });

  it('ask for the password before issuing any download link, and limit guesses', async () => {
    const d = doc();
    expect((await share({ document_id: d.id, password: 'short' })).status).toBe(400);
    const token = tokenOf((await share({ document_id: d.id, password: 'correct horse' })).body.url);
    expect(rowsOf(shareableLinks)[0].password_hash).not.toContain('correct horse');

    for (const guess of [undefined, 'wrong password']) {
      const res = await open(token, guess);
      expect(res.status).toBe(401);
      expect(JSON.stringify(res.body)).not.toContain('storage.test');
    }
    expect((await open(token, 'correct horse')).status).toBe(200);
    for (let i = 0; i < 8; i++) await open(token, 'wrong password');
    expect((await open(token, 'correct horse')).status).toBe(429);
  });

  it("cannot be made for someone else's document or by a signed-out visitor", async () => {
    const theirs = doc({ user_id: OTHER });
    expect((await share({ document_id: theirs.id })).status).toBe(404);
    expect((await share({})).status).toBe(400);
    me.userId = '';
    expect((await share({ document_id: theirs.id })).status).toBe(401);
    expect(rowsOf(shareableLinks)).toHaveLength(0);
  });
});

describe('bank-ready packs', () => {
  it('expose the selected documents and nothing else', async () => {
    paidCompany();
    const [a, b, c] = [doc(), doc({ kind: 'deliverable' }), doc()];
    const made = await share({ document_ids: [a.id, b.id, a.id] });
    const opened = await open(tokenOf(made.body.url));
    expect(opened.body.files.map((f: Row) => f.name).sort()).toEqual([a.file_name, b.file_name].sort());
    expect(JSON.stringify(opened.body)).not.toContain(c.r2_key);

    // Even a tampered row cannot reach another client's file.
    const theirs = doc({ user_id: OTHER });
    rowsOf(shareableLinks)[0].pack_document_ids = [a.id, theirs.id];
    expect((await open(tokenOf(made.body.url))).body.files).toHaveLength(1);
  });

  it("are refused as a whole when one document is not the client's", async () => {
    paidCompany();
    expect((await share({ document_ids: [doc().id, doc({ user_id: OTHER }).id] })).status).toBe(404);
    expect(rowsOf(shareableLinks)).toHaveLength(0);
  });

  it('are for clients, up to the configured size', async () => {
    const ids = [doc().id, doc().id, doc().id];
    expect((await share({ document_ids: ids })).status).toBe(403);
    paidCompany();
    vi.stubEnv('LOCKER_PACK_MAX_DOCUMENTS', '2');
    expect((await share({ document_ids: ids })).status).toBe(403);
    expect((await share({ document_ids: ids.slice(1) })).status).toBe(200);
  });
});

describe('expiry dates', () => {
  const patch = async (id: string, body: unknown) =>
    answer(await (await import('@/app/api/vault/[id]/route')).PATCH(request(body, 'PATCH'), at(id)));

  it('accept real dates only', () => {
    expect(parseExpiry('2028-02-29')).toEqual(new Date('2028-02-29T00:00:00Z'));
    expect(parseExpiry('')).toBeNull();
    for (const bad of ['2027-02-29', '2027-13-01', '30/06/2027', '1999-01-01', 20270101]) expect(parseExpiry(bad)).toBe('invalid');
  });

  it('are set and cleared by the owner only', async () => {
    const d = doc();
    expect((await patch(d.id, { expiry_date: '2027-01-31' })).status).toBe(200);
    expect(rowsOf(documents)[0].expiry_date).toEqual(new Date('2027-01-31T00:00:00Z'));
    expect((await patch(d.id, { expiry_date: 'soon' })).status).toBe(400);
    expect((await patch(d.id, {})).status).toBe(400);
    me.userId = OTHER;
    expect((await patch(d.id, { expiry_date: null })).status).toBe(404);
    me.userId = OWNER;
    expect((await patch(d.id, { expiry_date: null })).status).toBe(200);
    expect(rowsOf(documents)[0].expiry_date).toBeNull();
  });
});

describe('renewal requests', () => {
  const renew = async (id: string) =>
    answer(await (await import('@/app/api/vault/[id]/renewal/route')).POST(request(), at(id)));

  it('create one staff task per document and expiry date', async () => {
    paidCompany();
    const d = doc({ expiry_date: new Date('2027-01-31T00:00:00Z') });
    expect((await renew(d.id)).body).toEqual({ requested: true, alreadyRequested: false });
    expect((await renew(d.id)).body).toEqual({ requested: true, alreadyRequested: true });
    expect(rowsOf(tasks)).toEqual([
      expect.objectContaining({
        kind: 'renewal_request',
        company_id: COMPANY,
        user_id: OWNER,
        owner_id: 'va1',
        dedupe_key: `renewal_request:${d.id}:2027-01-31`,
      }),
    ]);
    expect(rowsOf(tasks)[0].due_at).toBeUndefined();
    rowsOf(documents)[0].expiry_date = new Date('2028-01-31T00:00:00Z');
    await renew(d.id);
    expect(rowsOf(tasks)).toHaveLength(2);
  });

  it("are refused for another client's document", async () => {
    const d = doc({ user_id: OTHER });
    expect((await renew(d.id)).status).toBe(404);
    expect(rowsOf(tasks)).toHaveLength(0);
  });
});
