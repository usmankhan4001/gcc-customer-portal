/**
 * A client deleting their own account (issue #17). Personal data is erased. Records of a paid or started engagement
 * are kept without the personal details, because what must legally be retained is the owner's decision and has not
 * been made (docs/ai/features/account-deletion.md). The users row stays as an anonymous placeholder so that those
 * records, and the append-only audit log, still point at something.
 */
import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/lib/db';
import {
  appSessions, clientNotes, companies, deviceTokens, documentAccessLog, documentRequests, documents, documentVersions,
  events, leads, milestones, notifications, orders, otpCodes, pendingFileDeletions, pushSubscriptions, quotes,
  referrals, renewals, savedItems, shareableLinks, tasks, userConsents, users,
} from '@/lib/db/schema';
import { CheckoutBusyError, releaseCheckout } from '@/lib/billing/renewal';
import { normalizePhone } from '@/lib/otp';
import { deleteFile, deleteFilesUnder, storageConfigured } from '@/lib/r2';
import { recordAudit } from '@/lib/staff/audit';

/**
 * What happens to every table that holds a client's data. tests/account-deletion.test.ts fails when a table that
 * points at a user, company, document, lead or order is added to the schema and not listed here.
 */
export const DELETION_POLICY: Record<string, string> = {
  users: 'Anonymised placeholder: name, email, phone, password, country, avatar and 2FA erased; disabled.',
  companies: 'Drafts never paid for are erased. Others are kept; names holding the person\'s name and free text are erased.',
  orders: 'Kept for kept companies (amounts, dates, payment ids); contact and activity details erased. Draft orders erased.',
  renewals: 'Kept for kept companies. Erased with drafts.',
  milestones: 'Kept for kept companies without descriptions. Erased with drafts.',
  documents: 'Every file is deleted. Rows of kept companies remain without file name or reason (review history).',
  document_versions: 'Erased, files deleted.',
  document_access_log: 'Erased with erased documents; kept for kept document rows (ids only).',
  shareable_links: 'Erased.',
  document_requests: 'Erased.',
  quotes: 'Erased.',
  notifications: 'Erased.',
  push_subscriptions: 'Erased.',
  device_tokens: 'Erased.',
  app_sessions: 'Erased.',
  saved_items: 'Erased.',
  otp_codes: 'Erased (by phone number).',
  client_notes: 'Erased.',
  tasks: 'Erased when only about erased records; otherwise title, notes and lead link erased.',
  leads: 'Erased (matched by account, email or phone), with their generated PDFs.',
  events: 'Erased.',
  user_consents: 'Kept as proof of what was accepted, linked to the placeholder; IP address, browser and lead link erased.',
  referrals: 'Own referrals erased (paid ones anonymised); the person\'s name and email erased from others\'.',
  audit_events: 'Kept unchanged: append-only. Holds names and emails in some entries (owner decision).',
  catalog_document_requirements: 'No client data.',
  jurisdiction_pricing: 'Staff reference only.',
  promo_banners: 'Staff reference only.',
};

const DELETED_NAME = 'Deleted account';
const NAME_PLACEHOLDER = '(name to be confirmed)'; // draft company names are "<legal name> (name to be confirmed)"
const PAID = ['paid', 'refunded', 'processing'];

export class DeletionBlockedError extends Error {}

const PAYMENT_PENDING = 'A payment is being confirmed. Try again once it has finished, or contact support.';

/** Any open checkout is closed first, so money cannot arrive for an account that no longer exists. */
async function closeOpenCheckouts(userId: string) {
  const open = await db.select().from(orders).where(eq(orders.user_id, userId));
  if (open.some((o) => o.payment_status === 'processing')) throw new DeletionBlockedError(PAYMENT_PENDING);
  for (const order of open) {
    try {
      await db.transaction((tx) => releaseCheckout(tx, order));
    } catch (error) {
      if (error instanceof CheckoutBusyError) throw new DeletionBlockedError(PAYMENT_PENDING);
      console.error('[account/delete] could not close a checkout', error);
      throw new DeletionBlockedError('We could not close an open payment page, so nothing was deleted. Please try again or contact support.');
    }
  }
}

export function phoneVariants(...numbers: (string | null | undefined)[]): string[] {
  const out = new Set<string>();
  for (const raw of numbers) {
    const digits = raw && !raw.startsWith('temp_') ? raw.replace(/\D/g, '') : '';
    if (digits.length >= 7) [raw!, normalizePhone(raw!), digits, `+${digits}`].forEach((v) => out.add(v));
  }
  return [...out];
}

const anyOf = (...conditions: (SQL | undefined | false)[]) => or(...conditions.filter((c): c is SQL => !!c))!;

export async function deleteClientAccount(userId: string, now = new Date()) {
  const eligible = (u: typeof users.$inferSelect | undefined) =>
    u && u.role === 'client' && u.account_status === 'active' && !u.deleted_at;
  const [account] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!eligible(account)) throw new DeletionBlockedError('This account cannot be deleted here.');
  await closeOpenCheckouts(userId);

  await db.transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update').limit(1);
    if (!eligible(user)) throw new DeletionBlockedError('This account cannot be deleted here.');
    const email = user.email?.toLowerCase();
    const phones = phoneVariants(user.whatsapp_number, user.whatsapp_verified_number);

    const myCompanies = await tx.select().from(companies).where(eq(companies.user_id, userId));
    const myOrders = await tx.select().from(orders).where(eq(orders.user_id, userId));
    // A payment page opened since the check above must be closed too.
    if (myOrders.some((o) => o.stripe_session_id && o.payment_status === 'unpaid')) throw new DeletionBlockedError(PAYMENT_PENDING);
    const kept = myCompanies.filter(
      (c) => c.status !== 'lead' || myOrders.some((o) => o.company_id === c.id && PAID.includes(o.payment_status))
    );
    const keptIds = new Set(kept.map((c) => c.id));
    const companyIds = myCompanies.map((c) => c.id);
    const droppedIds = companyIds.filter((id) => !keptIds.has(id));
    const inCompanies = (column: Parameters<typeof inArray>[0]) => companyIds.length > 0 && inArray(column, companyIds);

    const docs = await tx.select().from(documents).where(anyOf(eq(documents.user_id, userId), inCompanies(documents.company_id)));
    const docIds = docs.map((d) => d.id);
    const myLeads = await tx
      .select()
      .from(leads)
      .where(
        anyOf(
          eq(leads.converted_user_id, userId),
          !!email && sql`lower(${leads.email}) = ${email}`,
          phones.length > 0 && inArray(leads.whatsapp_number, phones)
        )
      );
    const leadIds = myLeads.map((l) => l.id);
    const versions = docIds.length
      ? await tx.select().from(documentVersions).where(inArray(documentVersions.document_id, docIds))
      : [];

    // Files are only queued here, so a rolled-back deletion loses nothing. The folder also catches uploads that
    // were never confirmed.
    const keys = [...new Set([...docs, ...versions].map((d) => d.r2_key).concat(myLeads.map((l) => l.pdf_r2_key ?? '')))];
    for (const r2_key of [...keys.filter(Boolean), `vault/${userId}/`]) {
      await tx.insert(pendingFileDeletions).values({ r2_key, created_at: now }).onConflictDoNothing();
    }

    // Documents.
    await tx.delete(shareableLinks).where(anyOf(eq(shareableLinks.created_by, userId), docIds.length > 0 && inArray(shareableLinks.document_id, docIds)));
    if (docIds.length) await tx.delete(documentVersions).where(inArray(documentVersions.document_id, docIds));
    for (const doc of docs) {
      if (doc.company_id && keptIds.has(doc.company_id)) {
        await tx
          .update(documents)
          .set({ file_name: 'Deleted file', r2_key: '', rejection_reason: null, status: 'archived' })
          .where(eq(documents.id, doc.id));
      } else {
        await tx.delete(documentAccessLog).where(eq(documentAccessLog.document_id, doc.id));
        await tx.delete(documents).where(eq(documents.id, doc.id));
      }
    }
    if (companyIds.length) await tx.delete(documentRequests).where(inArray(documentRequests.company_id, companyIds));

    // Account and marketing data.
    await tx.delete(notifications).where(eq(notifications.user_id, userId));
    await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.user_id, userId));
    await tx.delete(deviceTokens).where(eq(deviceTokens.user_id, userId));
    await tx.delete(appSessions).where(eq(appSessions.user_id, userId));
    await tx.delete(savedItems).where(eq(savedItems.user_id, userId));
    await tx.delete(quotes).where(eq(quotes.user_id, userId));
    if (phones.length) await tx.delete(otpCodes).where(inArray(otpCodes.whatsapp_number, phones));
    await tx.delete(clientNotes).where(anyOf(eq(clientNotes.user_id, userId), inCompanies(clientNotes.company_id)));

    const myTasks = await tx
      .select()
      .from(tasks)
      .where(
        anyOf(
          eq(tasks.user_id, userId),
          eq(tasks.created_by, userId),
          inCompanies(tasks.company_id),
          leadIds.length > 0 && inArray(tasks.lead_id, leadIds)
        )
      );
    for (const task of myTasks) {
      if (task.company_id && keptIds.has(task.company_id)) {
        await tx.update(tasks).set({ title: 'Task for a deleted account', notes: null, lead_id: null }).where(eq(tasks.id, task.id));
      } else {
        await tx.delete(tasks).where(eq(tasks.id, task.id));
      }
    }

    await tx.delete(events).where(anyOf(eq(events.user_id, userId), leadIds.length > 0 && inArray(events.lead_id, leadIds)));
    await tx
      .update(userConsents)
      .set({ user_id: userId, lead_id: null, ip_address: null, user_agent: null })
      .where(anyOf(eq(userConsents.user_id, userId), leadIds.length > 0 && inArray(userConsents.lead_id, leadIds)));
    if (leadIds.length) await tx.delete(leads).where(inArray(leads.id, leadIds));

    const noPerson = { referred_email: null, referred_name: null, note: null };
    await tx.update(referrals).set(noPerson).where(and(eq(referrals.referrer_user_id, userId), eq(referrals.status, 'paid')));
    await tx.delete(referrals).where(and(eq(referrals.referrer_user_id, userId), sql`${referrals.status} <> 'paid'`));
    await tx
      .update(referrals)
      .set(noPerson)
      .where(anyOf(eq(referrals.referred_user_id, userId), !!email && sql`lower(${referrals.referred_email}) = ${email}`));

    // Drafts go entirely. Renewals before orders: they point at them.
    for (const id of droppedIds) {
      await tx.delete(milestones).where(eq(milestones.company_id, id));
      await tx.delete(renewals).where(eq(renewals.company_id, id));
      await tx.delete(orders).where(eq(orders.company_id, id));
      await tx.delete(companies).where(eq(companies.id, id));
    }

    // Kept records lose the personal details.
    for (const company of kept) {
      const personal = company.company_name.endsWith(NAME_PLACEHOLDER);
      const name = personal ? `${DELETED_NAME} (name not confirmed)` : company.company_name;
      await tx
        .update(companies)
        .set({
          company_name: name, name_options: null, business_activity: null, annual_revenue_estimate: null,
          official_kyc_reference: null, hold_reason: null, next_action: null, bank_rejection_reason: null, updated_at: now,
        })
        .where(eq(companies.id, company.id));
      await tx.update(milestones).set({ description: null }).where(eq(milestones.company_id, company.id));
      for (const order of myOrders.filter((o) => o.company_id === company.id && o.line_items)) {
        // Invoice line names carry the company name.
        const json = JSON.stringify(order.line_items);
        const lineItems = JSON.parse(personal ? json.replaceAll(JSON.stringify(company.company_name).slice(1, -1), () => name) : json);
        for (const field of ['legalName', 'email', 'whatsappNumber', 'businessActivity']) delete lineItems.details?.[field];
        await tx.update(orders).set({ line_items: lineItems }).where(eq(orders.id, order.id));
      }
    }
    if (kept.length) {
      await tx
        .insert(tasks)
        .values({
          kind: 'follow_up',
          title: 'A client with company records deleted their account',
          notes: `${kept.length} company record(s) were kept without personal details and the client's files were deleted. Check for open work, refunds and renewals.`,
          company_id: kept[0].id,
          user_id: userId,
          due_at: now,
          dedupe_key: `account-deleted:${userId}`,
        })
        .onConflictDoNothing({ target: tasks.dedupe_key });
    }

    await tx
      .update(users)
      .set({
        email: null, whatsapp_number: `deleted_${userId}`, full_name: DELETED_NAME, password_hash: null,
        country_of_residence: null, whatsapp_verified_number: null, whatsapp_verified_at: null, avatar_url: null,
        totp_secret: null, totp_enabled: false, last_login_at: null, email_alerts_enabled: false,
        whatsapp_alerts_enabled: false, account_status: 'disabled', disabled_at: now, deleted_at: now, updated_at: now,
      })
      .where(eq(users.id, userId));
    // No names or contact details: this row can never be removed.
    await recordAudit(tx, { userId, name: null, role: 'client' }, {
      action: 'account.deleted',
      entityType: 'user',
      entityId: userId,
      details: { companiesKept: kept.length, companiesErased: droppedIds.length, filesQueued: keys.filter(Boolean).length },
    });
  });
}

const LATE_UPLOAD_MS = 60 * 60 * 1000;

/**
 * Deletes queued files from storage. A row is removed only once its file is gone, so failures are retried by the
 * daily job. Folders wait an hour first, so an upload link issued just before deletion has expired.
 */
export async function purgeQueuedFiles(now = new Date()) {
  const result = { deleted: 0, failed: 0 };
  // shortcut: one batch per run; raise it or loop if the queue ever backs up.
  const folderReady = new Date(now.getTime() - LATE_UPLOAD_MS);
  const files = await db.select().from(pendingFileDeletions).limit(500);
  const ready = files.filter((f) => !f.r2_key.endsWith('/') || f.created_at <= folderReady);
  if (!ready.length) return result;
  if (!storageConfigured()) {
    console.error(`[account/delete] file storage is not set up; ${ready.length} file deletion(s) are still waiting`);
    return { deleted: 0, failed: ready.length };
  }
  for (const { r2_key } of ready) {
    try {
      await (r2_key.endsWith('/') ? deleteFilesUnder(r2_key) : deleteFile(r2_key));
      await db.delete(pendingFileDeletions).where(eq(pendingFileDeletions.r2_key, r2_key));
      result.deleted++;
    } catch (error) {
      console.error('[account/delete] file deletion failed', error);
      result.failed++;
    }
  }
  return result;
}
