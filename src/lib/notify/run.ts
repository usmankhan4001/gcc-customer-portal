import { and, eq, inArray, lt, notInArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { auditEvents, catalogDocumentRequirements, companies, documentRequests, documents, orders, renewals, users } from '@/lib/db/schema';
import { recordAudit, SYSTEM_ACTOR } from '@/lib/staff/audit';
import { DAY_MS } from './due';
import { planReminders, type ReminderData } from './plan';
import { deliverClientMessage, queueClientMessage } from './send';

// shortcut: loads every live company on each daily run; filter in SQL once there are thousands.
async function loadReminderData(now: Date): Promise<ReminderData> {
  const live = await db
    .select({
      id: companies.id,
      userId: companies.user_id,
      name: companies.company_name,
      jurisdiction: companies.jurisdiction,
      packageKey: companies.package_key,
      stage: companies.stage,
      stageChangedAt: companies.stage_changed_at,
      onHold: companies.on_hold,
      waitingOn: companies.waiting_on,
    })
    .from(companies)
    .innerJoin(users, eq(companies.user_id, users.id))
    .where(
      and(
        notInArray(companies.status, ['lead', 'archived']),
        notInArray(companies.stage, ['cancelled', 'refunded']),
        eq(users.account_status, 'active'),
      ),
    );
  const ids = live.map((c) => c.id);
  if (!ids.length) return { companies: [], renewals: [], requirements: [], paid: [], uploads: [], requests: [], holds: [] };

  return {
    companies: live,
    renewals: await db
      .select({ id: renewals.id, companyId: renewals.company_id, year: renewals.renewal_year, dueDate: renewals.due_date, type: renewals.renewal_type })
      .from(renewals)
      .where(
        and(
          inArray(renewals.company_id, ids),
          inArray(renewals.status, ['upcoming', 'invoiced', 'overdue']),
          // The furthest mark is 90 days; two spare days cover the time of day.
          lt(renewals.due_date, new Date(now.getTime() + 92 * DAY_MS)),
        ),
      ),
    requirements: await db.select().from(catalogDocumentRequirements).where(eq(catalogDocumentRequirements.active, true)),
    paid: await db
      .select({ companyId: orders.company_id, paidAt: orders.paid_at })
      .from(orders)
      .where(and(inArray(orders.company_id, ids), eq(orders.order_type, 'new_formation'), eq(orders.payment_status, 'paid'))),
    uploads: await db
      .select({
        id: documents.id,
        companyId: documents.company_id,
        requirement_key: documents.requirement_key,
        review_status: documents.review_status,
        rejection_reason: documents.rejection_reason,
        created_at: documents.created_at,
        reviewedAt: documents.reviewed_at,
      })
      .from(documents)
      .where(and(inArray(documents.company_id, ids), eq(documents.kind, 'client_upload'), eq(documents.status, 'active'))),
    requests: await db.select().from(documentRequests).where(inArray(documentRequests.company_id, ids)),
    holds: await db
      .select({ companyId: auditEvents.company_id, at: auditEvents.created_at })
      .from(auditEvents)
      .where(and(inArray(auditEvents.company_id, ids), eq(auditEvents.action, 'company.hold'))),
  };
}

/**
 * One scheduled run. Safe to repeat or overlap: the unique dedupe key lets only the first insert deliver.
 * shortcut: a channel that fails is recorded on the notification and not retried, and sends are not throttled;
 * add a retry pass if failed deliveries show up.
 */
export async function runReminders(now = new Date()) {
  const due = planReminders(await loadReminderData(now), now);
  const result = { due: due.length, sent: 0, alreadySent: 0, failed: 0 };
  for (const { userId, companyId, message } of due) {
    try {
      const delivery = await db.transaction(async (tx) => {
        const queued = await queueClientMessage(tx, userId, message);
        if (queued) {
          await recordAudit(tx, SYSTEM_ACTOR, {
            action: 'reminder.sent',
            entityType: 'company',
            entityId: companyId,
            companyId,
            details: { title: message.title, key: message.dedupeKey },
          });
        }
        return queued;
      });
      if (!delivery) {
        result.alreadySent++;
        continue;
      }
      await deliverClientMessage(delivery);
      result.sent++;
    } catch (error) {
      // One bad row must not stop everyone else's reminders.
      result.failed++;
      console.error('[reminders] could not send', message.dedupeKey, error);
    }
  }
  return result;
}
