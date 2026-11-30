// Issue #17: delete-account removes user data. Runs the real route against an in-memory database.
import { readFileSync } from 'node:fs';
import { S3Client } from '@aws-sdk/client-s3';
import { getTableName, is, type Table } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETION_POLICY, purgeQueuedFiles } from '@/lib/account/delete';
import { generateToken, hashPassword, verifyToken } from '@/lib/auth';
import * as schema from '@/lib/db/schema';
import { otpSignInUser } from '@/lib/otp';
import { memoryDb } from './helpers/memory-db';

const mem = vi.hoisted(() => ({ current: null as unknown as ReturnType<typeof import('./helpers/memory-db').memoryDb> }));
vi.mock('@/lib/db', () => ({ db: new Proxy({}, { get: (_t, k: string) => (mem.current.db as never)[k] }) }));
const storage = vi.hoisted(() => ({ deleteFile: vi.fn(), deleteFilesUnder: vi.fn(), storageConfigured: vi.fn() }));
vi.mock('@/lib/r2', () => storage);
const closeCheckout = vi.hoisted(() => vi.fn());
vi.mock('@/lib/stripe', () => ({ closeCheckoutSession: closeCheckout, createCheckoutSession: vi.fn() }));
let cookie = '';
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: cookie }) }),
  headers: async () => new Headers(),
}));

const m = () => mem.current;
const PHONE = '+971500000021';
const EMAIL = 'sara@example.com';

async function signIn(extra: Record<string, unknown> = {}) {
  const user = m().add(schema.users, {
    whatsapp_number: PHONE, email: EMAIL, full_name: 'Sara Client', role: 'client',
    password_hash: hashPassword('correct horse'), country_of_residence: 'France', ...extra,
  });
  cookie = await generateToken({ userId: user.id, email: EMAIL, role: user.role as string });
  return user;
}

const post = (body: unknown) => new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body) });
const remove = async (body: unknown = { confirm: 'DELETE', password: 'correct horse' }) => {
  const { POST } = await import('@/app/api/v1/account/delete/route');
  return POST(post(body));
};

/** A paid company, an unpaid draft, and data in every table a client can appear in. */
function seed(userId: string, tag: string, phone: string, email: string) {
  const staff = m().add(schema.users, { whatsapp_number: `+9715000009${tag.length}`, role: 'operations' });
  const paid = m().add(schema.companies, {
    user_id: userId, company_name: 'Sara Client (name to be confirmed)', jurisdiction: 'uae', tier: 'tier_1_self',
    status: 'filing_in_progress', business_activity: 'Consulting', name_options: ['Sara Co'], hold_reason: 'Sara is away',
  });
  const draft = m().add(schema.companies, { user_id: userId, company_name: `Draft ${tag}`, jurisdiction: 'uae', tier: 'tier_1_self', status: 'lead' });
  const details = { legalName: 'Sara Client', email, whatsappNumber: phone, businessActivity: 'Consulting', countryOfResidence: 'France', termsVersion: 'v1' };
  const order = m().add(schema.orders, {
    user_id: userId, company_id: paid.id, order_type: 'new_formation', amount_total: 100000, payment_status: 'paid',
    line_items: { details, lines: [{ name: 'Licence: Sara Client (name to be confirmed)', totalCents: 100000 }] },
  });
  const draftOrder = m().add(schema.orders, {
    user_id: userId, company_id: draft.id, order_type: 'new_formation', amount_total: 5, payment_status: 'unpaid', stripe_session_id: `cs_${tag}`,
  });
  m().add(schema.renewals, { company_id: draft.id, renewal_year: 2027, due_date: new Date(), order_id: draftOrder.id });
  m().add(schema.milestones, { company_id: paid.id, stage_index: 0, stage_name: 'Order', description: 'Called Sara' });

  const doc = (company: string, key: string) =>
    m().add(schema.documents, { user_id: userId, company_id: company, file_name: 'sara-passport.pdf', r2_key: key, category: 'passport', rejection_reason: 'blurry' });
  const kept = doc(paid.id, `${tag}/kept`);
  const dropped = doc(draft.id, `${tag}/dropped`);
  m().add(schema.documentVersions, { document_id: kept.id, version_number: 1, r2_key: `${tag}/old`, file_name: 'sara-old.pdf' });
  m().add(schema.shareableLinks, { document_id: kept.id, token: `t-${tag}`, expires_at: new Date(), created_by: userId });
  m().add(schema.documentAccessLog, { document_id: dropped.id, action: 'viewed' });
  m().add(schema.documentRequests, { company_id: paid.id, requirement_key: 'custom:x', label: 'Sara proof' });
  m().add(schema.quotes, { jurisdiction: 'uae', package_key: 'p', addons: [], total_cents: 1, currency: 'usd', user_id: userId, expires_at: new Date() });
  m().add(schema.notifications, { user_id: userId, title: 't', message: 'Dear Sara' });
  m().add(schema.pushSubscriptions, { user_id: userId, endpoint: `https://p.example/${tag}`, p256dh_key: 'k', auth_key: 'a' });
  m().add(schema.deviceTokens, { user_id: userId, platform: 'android', token: `device-${tag}` });
  m().add(schema.appSessions, { user_id: userId, token_hash: 'h', device_name: 'Sara phone', platform: 'android', expires_at: new Date() });
  m().add(schema.savedItems, { user_id: userId, kind: 'calc', tool: 'vat', title: 'mine', data: {} });
  m().add(schema.otpCodes, { whatsapp_number: phone, otp_hash: 'h', expires_at: new Date() });
  m().add(schema.clientNotes, { user_id: userId, author_id: staff.id, body: 'Sara said...' });
  const lead = m().add(schema.leads, { email: email.toUpperCase(), source_tool: 'vat_scorer', pdf_r2_key: `${tag}/lead.pdf` });
  const phoneLead = m().add(schema.leads, { whatsapp_number: phone.slice(1), source_tool: 'vat_scorer' });
  m().add(schema.events, { event_type: 'tool.executed', lead_id: lead.id, ip_address: '10.0.0.1' });
  m().add(schema.events, { event_type: 'auth.login', user_id: userId });
  m().add(schema.userConsents, { lead_id: phoneLead.id, consent_type: 'marketing', consent_text: 'ok', granted: true, ip_address: '10.0.0.1' });
  m().add(schema.userConsents, { user_id: userId, consent_type: 'terms_of_service', consent_text: 'ok', granted: true, user_agent: 'x' });
  m().add(schema.referrals, { referrer_user_id: userId, referred_email: 'friend@example.com', status: 'sent' });
  m().add(schema.referrals, { referrer_user_id: userId, referred_email: 'paid@example.com', status: 'paid', commission_amount: 10 });
  m().add(schema.referrals, { referrer_user_id: staff.id, referred_email: email, referred_name: 'Sara', status: 'sent' });
  m().add(schema.tasks, { title: 'Call Sara', notes: 'Sara', company_id: paid.id, user_id: userId });
  m().add(schema.tasks, { title: 'Chase Sara draft', company_id: draft.id });
  m().add(schema.auditEvents, { actor_id: userId, actor_name: 'Sara Client', action: 'order.terms_accepted', entity_type: 'order', entity_id: order.id });
  return { paid, order, kept, staff };
}

const tables = () => (Object.values(schema) as unknown[]).filter((t): t is PgTable => is(t, PgTable));
const snapshot = () =>
  JSON.stringify(tables().filter((t) => getTableName(t) !== 'pending_file_deletions').map((t) => m().rows(t)));

beforeEach(() => {
  mem.current = memoryDb();
  storage.deleteFile.mockReset().mockResolvedValue(undefined);
  storage.deleteFilesUnder.mockReset().mockResolvedValue(undefined);
  storage.storageConfigured.mockReset().mockReturnValue(true);
  closeCheckout.mockReset().mockResolvedValue(true);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('deleting an account', () => {
  it('removes the personal data, keeps anonymised records and signs the person out', async () => {
    const user = await signIn();
    const { paid, order, kept } = seed(user.id, 'sara', PHONE, EMAIL);
    const res = await remove();
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(closeCheckout).toHaveBeenCalledWith('cs_sara');

    const rows = (t: Table) => m().rows(t);
    for (const t of [
      schema.notifications, schema.pushSubscriptions, schema.deviceTokens, schema.appSessions, schema.savedItems,
      schema.otpCodes, schema.clientNotes, schema.leads, schema.events, schema.quotes, schema.shareableLinks,
      schema.documentVersions, schema.documentRequests, schema.documentAccessLog, schema.renewals,
    ]) {
      expect(rows(t), getTableName(t)).toEqual([]);
    }
    expect(rows(schema.companies)).toMatchObject([
      { id: paid.id, company_name: 'Deleted account (name not confirmed)', business_activity: null, name_options: null, hold_reason: null },
    ]);
    expect(rows(schema.orders)).toMatchObject([{ id: order.id, amount_total: 100000, payment_status: 'paid' }]);
    expect(rows(schema.orders)[0].line_items).toEqual({
      details: { countryOfResidence: 'France', termsVersion: 'v1' },
      lines: [{ name: 'Licence: Deleted account (name not confirmed)', totalCents: 100000 }],
    });
    expect(rows(schema.documents)).toMatchObject([{ id: kept.id, file_name: 'Deleted file', r2_key: '', rejection_reason: null, status: 'archived' }]);
    expect(rows(schema.milestones)[0].description).toBeNull();
    expect(rows(schema.userConsents)).toHaveLength(2);
    for (const c of rows(schema.userConsents)) expect(c).toMatchObject({ user_id: user.id, lead_id: null, ip_address: null, user_agent: null });
    expect(rows(schema.referrals).map((r) => [r.referred_email, r.referred_name])).toEqual([[null, null], [null, null]]);
    expect(rows(schema.tasks).map((t) => t.title)).toEqual(['Task for a deleted account', 'A client with company records deleted their account']);

    const placeholder = rows(schema.users).find((u) => u.id === user.id)!;
    expect(placeholder).toMatchObject({
      email: null, full_name: 'Deleted account', password_hash: null, country_of_residence: null,
      whatsapp_number: `deleted_${user.id}`, account_status: 'disabled',
    });
    expect(placeholder.deleted_at).toBeTruthy();

    // The audit log survives untouched and gains one row without personal details.
    expect(rows(schema.auditEvents).map((a) => a.action)).toEqual(['order.terms_accepted', 'account.deleted']);
    expect(JSON.stringify(rows(schema.auditEvents)[1])).not.toContain('Sara');
    // Apart from that history, nothing identifying is left anywhere.
    const rest = snapshot().replace(JSON.stringify(rows(schema.auditEvents)), '');
    for (const secret of ['Sara', 'sara', PHONE.slice(1), '10.0.0.1', 'friend@example.com']) expect(rest).not.toContain(secret);

    // Every file went; the folder of unconfirmed uploads follows once old upload links have expired.
    expect(storage.deleteFile.mock.calls.map((c) => c[0]).sort()).toEqual(['sara/dropped', 'sara/kept', 'sara/lead.pdf', 'sara/old']);
    expect(storage.deleteFilesUnder).not.toHaveBeenCalled();
    await purgeQueuedFiles(new Date(Date.now() + 2 * 60 * 60 * 1000));
    expect(storage.deleteFilesUnder).toHaveBeenCalledWith(`vault/${user.id}/`);
    expect(rows(schema.pendingFileDeletions)).toEqual([]);

    // The old cookie is dead, and the same number now starts a new, empty account.
    expect(await verifyToken(cookie)).toBeNull();
    expect((await otpSignInUser(PHONE))!.id).not.toBe(user.id);
  });

  it('leaves everyone else alone', async () => {
    const other = m().add(schema.users, { whatsapp_number: '+971500000099', email: 'omar@example.com', role: 'client' });
    seed(other.id, 'omar', '+971500000099', 'omar@example.com');
    const before = snapshot();
    await signIn();
    expect((await remove()).status).toBe(200);
    for (const row of JSON.parse(before).flat()) expect(snapshot()).toContain(JSON.stringify(row));
    expect(closeCheckout).not.toHaveBeenCalled();
  });

  it('needs the word DELETE and the password', async () => {
    await signIn();
    expect((await remove({ password: 'correct horse' })).status).toBe(400);
    expect((await remove({ confirm: 'DELETE' })).status).toBe(403);
    expect((await remove({ confirm: 'DELETE', password: 'wrong' })).status).toBe(403);
    expect(m().rows(schema.users)[0].deleted_at).toBeNull();
  });

  it('asks a WhatsApp-only account for a code sent to its own number', async () => {
    vi.stubEnv('NODE_ENV', 'production'); // no fixed development code
    const { hashToken } = await import('@/lib/auth');
    await signIn({ password_hash: null });
    expect((await remove({ confirm: 'DELETE' })).status).toBe(403);
    m().add(schema.otpCodes, { whatsapp_number: PHONE, otp_hash: hashToken('735190'), expires_at: new Date(Date.now() + 60_000) });
    expect((await remove({ confirm: 'DELETE', otp: '111111' })).status).toBe(403);
    expect((await remove({ confirm: 'DELETE', otp: '735190' })).status).toBe(200);
    vi.unstubAllEnvs();
  });

  it('is refused for staff', async () => {
    await signIn({ role: 'super_admin' });
    expect((await remove()).status).toBe(403);
    expect(m().rows(schema.users)[0]).toMatchObject({ deleted_at: null, email: EMAIL });
  });

  it.each([
    ['a payment is processing', { payment_status: 'processing' }, () => {}],
    ['a checkout has just been paid', { stripe_session_id: 'cs_1' }, () => closeCheckout.mockResolvedValue(false)],
    ['the payment service cannot be reached', { stripe_session_id: 'cs_1' }, () => closeCheckout.mockRejectedValue(new Error('down'))],
  ])('changes nothing while %s', async (_label, order, arrange) => {
    const user = await signIn();
    const company = m().add(schema.companies, { user_id: user.id, company_name: 'C', jurisdiction: 'uae', tier: 'tier_1_self', status: 'lead' });
    m().add(schema.orders, { user_id: user.id, company_id: company.id, order_type: 'new_formation', amount_total: 1, ...order });
    arrange();
    expect((await remove()).status).toBe(409);
    expect(m().rows(schema.users)[0]).toMatchObject({ email: EMAIL, deleted_at: null });
    expect(m().rows(schema.orders)[0].stripe_session_id).toBe((order as { stripe_session_id?: string }).stripe_session_id ?? null);
    expect(storage.deleteFile).not.toHaveBeenCalled();
  });
});

describe('file deletion queue', () => {
  it('keeps a file queued until storage confirms it is gone', async () => {
    m().add(schema.pendingFileDeletions, { r2_key: 'a/b' });
    storage.storageConfigured.mockReturnValue(false);
    expect(await purgeQueuedFiles()).toEqual({ deleted: 0, failed: 1 });
    storage.storageConfigured.mockReturnValue(true);
    storage.deleteFile.mockRejectedValueOnce(new Error('down'));
    expect(await purgeQueuedFiles()).toEqual({ deleted: 0, failed: 1 });
    expect(m().rows(schema.pendingFileDeletions)).toHaveLength(1);
    expect(await purgeQueuedFiles()).toEqual({ deleted: 1, failed: 0 });
    expect(m().rows(schema.pendingFileDeletions)).toHaveLength(0);
  });

  it('deletes a folder only for one account id', async () => {
    const send = vi.spyOn(S3Client.prototype, 'send').mockImplementation(async (command: any) =>
      command.constructor.name === 'ListObjectsV2Command' ? { Contents: [{ Key: `${command.input.Prefix}x` }] } : {}
    );
    const real = await vi.importActual<typeof import('@/lib/r2')>('@/lib/r2');
    for (const bad of ['', 'vault/', '/', 'vault/abc/', `vault/${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}`]) {
      await expect(real.deleteFilesUnder(bad)).rejects.toThrow('Refusing');
    }
    expect(send).not.toHaveBeenCalled();
    await real.deleteFilesUnder('vault/0f8fad5b-d9cb-469f-a165-70867728950e/');
    expect(send).toHaveBeenCalledTimes(2);
    send.mockRestore();
  });

  it('is retried by the daily job', () => {
    expect(readFileSync('src/app/api/cron/reminders/route.ts', 'utf8')).toContain('await purgeQueuedFiles()');
  });
});

describe('schema coverage', () => {
  it('has a deletion rule for every table that can hold a client\'s data', () => {
    const owners = new Set(['users', 'companies', 'documents', 'leads', 'orders']);
    const missing = tables()
      .map((t) => getTableConfig(t))
      .filter(
        (c) =>
          c.foreignKeys.some((fk) => owners.has(getTableName(fk.reference().foreignTable))) ||
          c.columns.some((col) => /(^|_)(user_id|email|whatsapp_number|company_id|actor_id)$/.test(col.name))
      )
      .map((c) => c.name)
      .filter((name) => !DELETION_POLICY[name]);
    expect(missing).toEqual([]);
  });
});
