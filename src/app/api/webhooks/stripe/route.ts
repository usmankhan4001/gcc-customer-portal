import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { and, eq, inArray, ne, notInArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { companies, orders } from '@/lib/db/schema';
import { sendPushToUser } from '@/lib/push';
import { recordAudit, SYSTEM_ACTOR } from '@/lib/staff/audit';
import { pickAssignee } from '@/lib/orders/assign';
import { readSnapshot } from '@/lib/orders/confirmation';
import { stageMessage } from '@/lib/notify/events';
import { deliverClientMessage, queueClientMessage } from '@/lib/notify/send';
import { captureServerEvent } from '@/lib/posthog-server';
import { claimWebhookEvent, releaseWebhookEvent } from '@/lib/webhook-dedupe';
import { emailPaymentAlert, raisePaymentTask } from '@/lib/billing/alerts';
import { settleRenewal } from '@/lib/billing/renewal';
import { formatMoney } from '@/lib/catalog/quote';

let _stripe: Stripe | null = null;
function getStripe(): Stripe {
  if (!_stripe) {
    _stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
      apiVersion: '2026-08-26.dahlia',
    });
  }
  return _stripe;
}

function getWebhookSecret(): string {
  return process.env.STRIPE_WEBHOOK_SECRET!;
}

async function handleCheckoutCompleted(session: Stripe.Checkout.Session): Promise<void> {
  const orderId = session.metadata?.order_id;
  const companyId = session.metadata?.company_id;

  if (!orderId || !companyId) {
    console.error('[webhooks/stripe] Missing order_id or company_id in session metadata');
    return;
  }

  // A delayed payment method reports "completed" before the money arrives; async_payment_succeeded follows.
  if (session.payment_status === 'unpaid') {
    await db
      .update(orders)
      .set({ payment_status: 'processing' })
      .where(and(eq(orders.id, orderId), eq(orders.stripe_session_id, session.id), inArray(orders.payment_status, ['unpaid', 'failed'])));
    return;
  }

  const now = new Date();
  const assignee = await pickAssignee();

  // One transaction: a failure part-way must not leave a paid order with no application, because Stripe's retry
  // would then find it paid and stop.
  const paid = await db.transaction(async (tx) => {
    // Only the first transition to "paid" returns a row; a repeat for a paid order does nothing.
    const [order] = await tx
      .update(orders)
      .set({
        payment_status: 'paid',
        stripe_session_id: session.id,
        stripe_payment_intent_id:
          typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id,
        paid_at: now,
      })
      .where(and(eq(orders.id, orderId), inArray(orders.payment_status, ['unpaid', 'processing', 'failed'])))
      .returning();

    if (!order) {
      console.log(`[webhooks/stripe] Order ${orderId} already paid or not found - no side effects`);
      return null;
    }
    if (order.order_type === 'renewal') return { renewal: await settleRenewal(tx, order, now) };

    // Payment makes the application: only a company still at 'lead' (unpaid) moves on, so this can never move a case
    // backwards. It starts at Order confirmed and goes to the Incorporation VA with the least open work.
    const [company] = await tx
      .update(companies)
      .set({
        status: 'onboarding',
        stage: 'order_confirmed',
        stage_changed_at: now,
        updated_at: now,
        ...(assignee ? { assigned_to: assignee } : {}),
      })
      .where(and(eq(companies.id, companyId), eq(companies.status, 'lead')))
      .returning();
    if (!company) {
      console.log(`[webhooks/stripe] Company ${companyId} already past lead - nothing to start`);
      return null;
    }

    await recordAudit(tx, SYSTEM_ACTOR, {
      action: 'order.paid',
      entityType: 'order',
      entityId: orderId,
      companyId,
      details: { amount: order.amount_total, currency: order.currency, assignedTo: assignee },
    });
    await recordAudit(tx, SYSTEM_ACTOR, {
      action: 'stage.changed',
      entityType: 'company',
      entityId: companyId,
      companyId,
      details: { to: 'order_confirmed', via: 'payment' },
    });

    // The client is told once: the key is the same if Stripe retries, so a repeat inserts nothing.
    const message = stageMessage('order_confirmed', { id: company.id, name: company.company_name }, now, readSnapshot(order.line_items).timeline);
    const delivery = message ? await queueClientMessage(tx, company.user_id, message) : null;
    return { order, company, delivery };
  });
  if (!paid) return;
  if (paid.renewal) {
    const { userId, delivery, alert } = paid.renewal;
    if (delivery) {
      await deliverClientMessage(delivery);
      await sendPushToUser(userId, { title: delivery.message.title, body: delivery.message.message, url: '/dashboard' }).catch(() => undefined);
    }
    await emailPaymentAlert(alert);
    return;
  }
  const { order, company, delivery } = paid;

  // Sent after the commit: a delivery failure is recorded on the notification and never undoes the payment.
  if (delivery) {
    await deliverClientMessage(delivery);
    await sendPushToUser(company.user_id, { title: delivery.message.title, body: delivery.message.message, url: '/dashboard' }).catch(() => undefined);
  }

  captureServerEvent(company.user_id, 'checkout_completed', {
    company_id: company.id,
    jurisdiction: company.jurisdiction,
    amount_usd: order.amount_total / 100,
  });

  console.log(`[webhooks/stripe] Order ${orderId} processed successfully`);
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type FailureKind = 'expired' | 'delayed_failed' | 'declined';

const FAILURE_TITLE: Record<FailureKind, string> = {
  expired: 'checkout expired unpaid',
  delayed_failed: 'payment failed',
  declined: 'card payment declined',
};

// The order (and its renewal) stays open. Staff hear about every failed renewal payment, and about failed
// formation payments except a checkout that was simply abandoned.
async function reportFailure(tx: Tx, order: typeof orders.$inferSelect, kind: FailureKind, key: string, reason?: string) {
  await recordAudit(tx, SYSTEM_ACTOR, {
    action: 'order.payment_failed',
    entityType: 'order',
    entityId: order.id,
    companyId: order.company_id,
    details: { kind, ...(reason ? { reason } : {}) },
  });
  if (kind === 'expired' && order.order_type !== 'renewal') return null;
  const what = order.order_type === 'renewal' ? 'Renewal' : 'Order';
  return raisePaymentTask(tx, {
    key,
    title: `${what} ${FAILURE_TITLE[kind]}`,
    notes: `${formatMoney(order.amount_total, order.currency)}, order ${order.id}. It is still unpaid.${reason ? ` Stripe: ${reason}` : ''}`,
    order,
  });
}

// Abandoned or failed checkouts: mark the still-unpaid order; never touch a paid or refunded one.
async function handleCheckoutFailed(session: Stripe.Checkout.Session, kind: FailureKind): Promise<void> {
  const orderId = session.metadata?.order_id;
  if (!orderId) return;
  const alert = await db.transaction(async (tx) => {
    // Only the order's current checkout counts: an earlier one, expired on a retry, says nothing about it.
    const [order] = await tx
      .update(orders)
      .set({ payment_status: 'failed' })
      .where(and(eq(orders.id, orderId), eq(orders.stripe_session_id, session.id), notInArray(orders.payment_status, ['paid', 'refunded'])))
      .returning();
    return order ? reportFailure(tx, order, kind, `checkout:${session.id}`) : null;
  });
  await emailPaymentAlert(alert);
}

// A declined card: the checkout stays open for another try, so the order's status does not change.
async function handlePaymentDeclined(intent: Stripe.PaymentIntent): Promise<void> {
  const orderId = intent.metadata?.order_id;
  if (!orderId) return;
  const alert = await db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order || order.payment_status === 'paid' || order.payment_status === 'refunded') return null;
    return reportFailure(tx, order, 'declined', `declined:${intent.id}`, intent.last_payment_error?.message);
  });
  await emailPaymentAlert(alert);
}

// A refund changes the order's payment status only. The company stage (Refunded is a Super Admin decision) and the
// renewal status are never moved from here: staff are told and decide.
async function handleChargeRefunded(charge: Stripe.Charge): Promise<void> {
  const intent = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
  const orderId = charge.metadata?.order_id;
  const alert = await db.transaction(async (tx) => {
    let [order] = intent ? await tx.select().from(orders).where(eq(orders.stripe_payment_intent_id, intent)).limit(1) : [];
    // A refund can arrive before the payment was recorded.
    if (!order && orderId) [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) {
      console.log(`[webhooks/stripe] Refunded charge ${charge.id} matches no order`);
      return null;
    }
    const amount = formatMoney(charge.amount_refunded, charge.currency);
    const another = !!order.stripe_payment_intent_id && order.stripe_payment_intent_id !== intent;

    if (another || !charge.refunded) {
      const raised = await raisePaymentTask(tx, {
        key: `refund:${charge.id}:${charge.amount_refunded}`,
        title: another ? 'Refund on a second payment for an order' : 'Partial refund',
        notes: `${amount} refunded on order ${order.id}. The order status was not changed.`,
        order,
      });
      if (raised) {
        await recordAudit(tx, SYSTEM_ACTOR, {
          action: 'order.refund_noted',
          entityType: 'order',
          entityId: order.id,
          companyId: order.company_id,
          details: { amount: charge.amount_refunded, currency: charge.currency, secondPayment: another },
        });
      }
      return raised;
    }

    const [refunded] = await tx
      .update(orders)
      .set({ payment_status: 'refunded', stripe_payment_intent_id: intent })
      .where(and(eq(orders.id, order.id), ne(orders.payment_status, 'refunded')))
      .returning();
    if (!refunded) return null;
    await recordAudit(tx, SYSTEM_ACTOR, {
      action: 'order.refunded',
      entityType: 'order',
      entityId: order.id,
      companyId: order.company_id,
      details: { amount: charge.amount_refunded, currency: charge.currency },
    });
    const renewal = order.order_type === 'renewal';
    const next = renewal
      ? 'The renewal status was not changed: reopen it under Renewals if it is still to be paid.'
      : 'The company stage was not changed: a Super Admin sets it to Refunded if the application ends.';
    return raisePaymentTask(tx, {
      key: `refunded:${order.id}`,
      title: renewal ? 'Renewal payment refunded' : 'Order refunded',
      notes: `${amount} refunded on order ${order.id}. ${next}`,
      order,
    });
  });
  await emailPaymentAlert(alert);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const body = await request.text();
    const signature = request.headers.get('Stripe-Signature');

    if (!signature) {
      return NextResponse.json({ error: 'Missing Stripe-Signature header' }, { status: 400 });
    }

    let event: Stripe.Event;
    try {
      event = getStripe().webhooks.constructEvent(body, signature, getWebhookSecret());
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Webhook verification failed';
      console.error('[webhooks/stripe] Signature verification failed:', message);
      return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
    }

    // Stripe retries and duplicates: process each event id once.
    if (!(await claimWebhookEvent('stripe', event.id))) {
      return NextResponse.json({ received: true, duplicate: true }, { status: 200 });
    }

    try {
      switch (event.type) {
        case 'checkout.session.completed':
        case 'checkout.session.async_payment_succeeded':
          await handleCheckoutCompleted(event.data.object);
          break;
        case 'checkout.session.expired':
          await handleCheckoutFailed(event.data.object, 'expired');
          break;
        case 'checkout.session.async_payment_failed':
          await handleCheckoutFailed(event.data.object, 'delayed_failed');
          break;
        case 'payment_intent.payment_failed':
          await handlePaymentDeclined(event.data.object);
          break;
        case 'charge.refunded':
          await handleChargeRefunded(event.data.object);
          break;
      }
    } catch (error) {
      // Let Stripe's retry through: the claim must not make it look like a duplicate.
      await releaseWebhookEvent('stripe', event.id);
      throw error;
    }

    return NextResponse.json({ received: true }, { status: 200 });
  } catch (error) {
    console.error('[webhooks/stripe] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
