import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { companies, orders, renewals, users } from '@/lib/db/schema';
import { canRemind, renewalName } from '@/lib/admin-ui/renewals';
import { CheckoutBusyError, releaseCheckout } from '@/lib/billing/renewal';
import { getServerSession } from '@/lib/session';
import { recordAudit } from '@/lib/staff/audit';
import { createCheckoutSession } from '@/lib/stripe';
import { captureServerEvent } from '@/lib/posthog-server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ id: string }> };

const no = (status: 404 | 409, error: string) => ({ ok: false as const, status, error });

/**
 * POST /api/renewals/:id/pay: the owner of the company gets a renewal invoice (an order) and a Stripe checkout.
 * Nothing is read from the request body: the amount is the fee staff recorded on the renewal. The renewal row is
 * locked and any earlier checkout closed first, so only one checkout per renewal can be paid.
 */
export async function POST(request: NextRequest, { params }: Params) {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: 'Please sign in to continue.' }, { status: 401 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!process.env.STRIPE_SECRET_KEY?.trim()) {
    return NextResponse.json({ error: 'Online payment is not available right now. Nothing was charged. Please contact support.' }, { status: 503 });
  }
  const origin = request.headers.get('origin') || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3005';

  try {
    // shortcut: the row lock is held while Stripe answers; fine at this volume.
    const result = await db.transaction(async (tx) => {
      const [renewal] = await tx.select().from(renewals).where(eq(renewals.id, id)).for('update').limit(1);
      if (!renewal) return no(404, 'Not found');
      const [row] = await tx
        .select({ company: companies, email: users.email, accountStatus: users.account_status })
        .from(companies)
        .innerJoin(users, eq(companies.user_id, users.id))
        .where(and(eq(companies.id, renewal.company_id), eq(companies.user_id, session.userId)))
        .limit(1);
      // Not found and not yours look the same.
      if (!row || row.company.user_id !== session.userId || row.accountStatus !== 'active') return no(404, 'Not found');
      const { company } = row;
      if (!canRemind(renewal.status, company.status, company.stage)) return no(409, 'This renewal does not need a payment.');
      const fee = renewal.fee_cents;
      if (!fee) return no(409, 'No fee has been set for this renewal yet. Please contact support.');

      let [order] = renewal.order_id ? await tx.select().from(orders).where(eq(orders.id, renewal.order_id)).limit(1) : [];
      if (order?.payment_status === 'paid') return no(409, 'A payment for this renewal was already received. Please contact support.');
      // A refunded invoice stays as the record of that payment; paying again gets a new one.
      if (order?.payment_status === 'refunded') order = undefined!;
      if (order) await releaseCheckout(tx, order);

      const name = `${renewalName(renewal.renewal_type)} ${renewal.renewal_year}: ${company.company_name}`;
      const invoice = {
        amount_total: fee,
        currency: 'usd',
        payment_status: 'unpaid' as const,
        stripe_session_id: null,
        line_items: {
          renewalId: id,
          lines: [{ kind: 'renewal', key: id, name, quantity: 1, unitCents: fee, totalCents: fee }],
        },
      };
      [order] = order
        ? await tx.update(orders).set(invoice).where(eq(orders.id, order.id)).returning()
        : await tx.insert(orders).values({ ...invoice, user_id: session.userId, company_id: company.id, order_type: 'renewal' }).returning();
      await tx.update(renewals).set({ status: 'invoiced', order_id: order.id }).where(eq(renewals.id, id));

      const back = `${origin}/dashboard?company=${company.id}#renewal-payments`;
      const checkout = await createCheckoutSession({
        orderId: order.id,
        companyId: company.id,
        amount: fee,
        currency: invoice.currency,
        customerEmail: row.email ?? '',
        companyName: company.company_name,
        lines: [{ name, unitAmount: fee, quantity: 1 }],
        successUrl: `${origin}/dashboard/confirmation?order=${order.id}`,
        cancelUrl: back,
      });
      await tx.update(orders).set({ stripe_session_id: checkout.id }).where(eq(orders.id, order.id));
      await recordAudit(tx, { userId: session.userId, name: null, role: 'client' }, {
        action: 'renewal.checkout_started',
        entityType: 'order',
        entityId: order.id,
        companyId: company.id,
        details: { renewalId: id, amount: fee, currency: invoice.currency },
      });
      return { ok: true as const, url: checkout.url, amount: fee };
    });

    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    captureServerEvent(session.userId, 'checkout_started', { renewal_id: id, amount: result.amount / 100 });
    return NextResponse.json({ url: result.url });
  } catch (error) {
    if (error instanceof CheckoutBusyError) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error('[renewals/pay]', error);
    return NextResponse.json({ error: 'We could not start the payment. Nothing was charged. Please try again or contact support.' }, { status: 502 });
  }
}
