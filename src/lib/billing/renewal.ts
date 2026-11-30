/** Renewal payment rules shared by the client's pay route, the staff routes and the Stripe webhook. */
import { and, eq, isNull } from 'drizzle-orm';
import type { db } from '@/lib/db';
import { companies, orders, renewals } from '@/lib/db/schema';
import { renewalName } from '@/lib/admin-ui/renewals';
import { formatMoney } from '@/lib/catalog/quote';
import { renewalPaidMessage } from '@/lib/notify/events';
import { queueClientMessage } from '@/lib/notify/send';
import { recordAudit, SYSTEM_ACTOR } from '@/lib/staff/audit';
import { closeCheckoutSession } from '@/lib/stripe';
import { raisePaymentTask } from './alerts';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type OrderRow = typeof orders.$inferSelect;

/** Thrown inside a transaction, so nothing is changed. */
export class CheckoutBusyError extends Error {
  constructor() {
    super('A payment for this renewal is being confirmed. Please check again in a few minutes.');
  }
}

/**
 * Makes sure an earlier checkout can no longer be paid, before the fee or the status changes under it.
 * A failed order's session is already expired or declined for good.
 */
export async function releaseCheckout(tx: Tx, order: Pick<OrderRow, 'id' | 'stripe_session_id' | 'payment_status'>): Promise<void> {
  if (!order.stripe_session_id || !['unpaid', 'processing'].includes(order.payment_status)) return;
  // Cleared first, so the closed session's "expired" event matches no order and raises no alert.
  await tx.update(orders).set({ stripe_session_id: null }).where(eq(orders.id, order.id));
  if (!(await closeCheckoutSession(order.stripe_session_id))) throw new CheckoutBusyError();
}

/** The same calendar day one year on; 29 February becomes 28 February. */
export function nextDueDate(due: Date): Date {
  const next = new Date(due);
  next.setUTCFullYear(due.getUTCFullYear() + 1);
  if (next.getUTCMonth() !== due.getUTCMonth()) next.setUTCDate(0);
  return next;
}

/**
 * A renewal order has just become paid (the caller's guarded update makes that happen once). Marks the renewal
 * paid and records next year's, with no fee: staff set it when it is known.
 */
export async function settleRenewal(tx: Tx, order: OrderRow, now: Date) {
  const [renewal] = await tx.select().from(renewals).where(eq(renewals.order_id, order.id)).for('update').limit(1);
  const [company] = await tx.select().from(companies).where(eq(companies.id, order.company_id)).limit(1);
  await recordAudit(tx, SYSTEM_ACTOR, {
    action: 'order.paid',
    entityType: 'order',
    entityId: order.id,
    companyId: order.company_id,
    details: { amount: order.amount_total, currency: order.currency, renewalId: renewal?.id ?? null },
  });

  const ended = !company || company.stage === 'cancelled' || company.stage === 'refunded' || company.status === 'archived';
  if (!renewal || renewal.status === 'paid' || renewal.status === 'renewed' || ended) {
    // Money arrived for something already closed: a person has to decide whether to refund it.
    const alert = await raisePaymentTask(tx, {
      key: `unexpected:${order.id}`,
      title: 'Renewal payment received for a closed renewal or company',
      notes: `${formatMoney(order.amount_total, order.currency)} was paid on order ${order.id}. Check whether it should be refunded. Nothing else was changed.`,
      order,
    });
    return { userId: order.user_id, delivery: null, alert };
  }

  await tx.update(renewals).set({ status: 'paid' }).where(eq(renewals.id, renewal.id));

  const due = nextDueDate(renewal.due_date);
  const year = due.getUTCFullYear();
  const [existing] = await tx
    .select({ id: renewals.id })
    .from(renewals)
    .where(
      and(
        eq(renewals.company_id, renewal.company_id),
        renewal.renewal_type ? eq(renewals.renewal_type, renewal.renewal_type) : isNull(renewals.renewal_type),
        eq(renewals.renewal_year, year),
      ),
    )
    .limit(1);
  if (!existing) {
    await tx.insert(renewals).values({ company_id: renewal.company_id, renewal_type: renewal.renewal_type, renewal_year: year, due_date: due });
  }
  await recordAudit(tx, SYSTEM_ACTOR, {
    action: 'renewal.paid',
    entityType: 'company',
    entityId: renewal.company_id,
    companyId: renewal.company_id,
    details: { renewalId: renewal.id, year: renewal.renewal_year, nextDueDate: existing ? null : due.toISOString().slice(0, 10) },
  });

  const message = renewalPaidMessage(
    { id: company.id, name: company.company_name },
    `${renewal.renewal_year} ${renewalName(renewal.renewal_type).toLowerCase()}`,
    formatMoney(order.amount_total, order.currency),
    order.id,
  );
  return { userId: order.user_id, delivery: await queueClientMessage(tx, order.user_id, message), alert: null };
}
