import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { auditEvents, companies, orders, quotes, users } from '@/lib/db/schema';
import { RESTRICTED } from '@/lib/orders/screening';
import { alertScreeners } from '@/lib/orders/screening-alert';
import { verifyToken } from '@/lib/auth';
import { closeCheckoutSession, createCheckoutSession } from '@/lib/stripe';
import { captureServerEvent } from '@/lib/posthog-server';
import { loadCatalog } from '@/lib/catalog/load';
import { priceQuote, type Selection } from '@/lib/catalog/quote';
import { engagementUrl, parseOrderDetails, TERMS_VERSION, termsUrl } from '@/lib/catalog/order';
import { packageTimeline, type OrderSnapshot } from '@/lib/orders/confirmation';
import { recordConsent } from '@/lib/consent';
import { clientIp } from '@/lib/rate-limit';
import { recordAudit } from '@/lib/staff/audit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/orders  { quoteId, expectedTotalCents, legalName, email, whatsappNumber, countryOfResidence,
 *                     businessActivity, inRestrictedIndustry, acceptedTerms }
 * Turns a quote into an unpaid order and a Stripe checkout. The price is worked out again from the catalog here,
 * so what the browser sends is never trusted. The WhatsApp number must already be verified (/api/orders/phone),
 * and the acceptance of the terms is recorded before Stripe is called. Calling it again for the same quote
 * reuses the same order.
 */
export async function POST(request: NextRequest) {
  const token = (await cookies()).get('gcc_session')?.value;
  const session = token ? await verifyToken(token) : null;
  if (!session) return NextResponse.json({ error: 'Please sign in to continue.' }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }
  const quoteId = typeof body?.quoteId === 'string' ? body.quoteId : '';
  if (!UUID.test(quoteId)) return NextResponse.json({ error: 'That quote was not found. Please choose your package again.' }, { status: 404 });

  const parsed = parseOrderDetails(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.message }, { status: 400 });

  const [quote] = await db.select().from(quotes).where(eq(quotes.id, quoteId)).limit(1);
  if (!quote || quote.expires_at < new Date() || (quote.user_id && quote.user_id !== session.userId)) {
    return NextResponse.json({ error: 'That quote has expired. Please choose your package again.' }, { status: 404 });
  }

  const [user] = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);
  if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  const number = parsed.details.whatsappNumber;
  if (user.whatsapp_number !== number || user.whatsapp_verified_number !== number) {
    return NextResponse.json({ error: 'Verify your WhatsApp number with the one-time code first.', needsPhoneVerification: true }, { status: 403 });
  }

  // An account that already has an email keeps it; one created by WhatsApp sign-in gets it here.
  const details = { ...parsed.details, email: user.email || parsed.details.email };
  const actor = { userId: user.id, name: details.legalName, role: 'client' };

  // A restricted industry stops the order here and goes to staff; nothing is charged or created.
  if (details.inRestrictedIndustry) {
    const [before] = await db
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(and(eq(auditEvents.action, RESTRICTED), eq(auditEvents.entity_id, quote.id)))
      .limit(1);
    await recordAudit(db, actor, {
      action: RESTRICTED,
      entityType: 'order',
      entityId: quote.id,
      details: { jurisdiction: quote.jurisdiction, activity: details.businessActivity, email: details.email },
    });
    // One email per quote, however often the client presses the button.
    if (!before) await alertScreeners(quote.jurisdiction);
    return NextResponse.json(
      { error: 'Your business type needs a manual review first. Our team will contact you. You have not been charged.', restricted: true },
      { status: 409 },
    );
  }

  if (!user.email) {
    const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.email, details.email)).limit(1);
    if (taken) return NextResponse.json({ error: 'That email belongs to another account. Sign in to it, or use a different email.' }, { status: 409 });
  }

  const catalog = await loadCatalog(quote.jurisdiction);
  const priced = priceQuote(
    { jurisdiction: quote.jurisdiction, packageKey: quote.package_key, addons: quote.addons as Selection['addons'] },
    catalog.packages,
    catalog.addons,
  );
  if (!priced.ok) return NextResponse.json({ error: priced.message }, { status: 422 });
  if (typeof body.expectedTotalCents === 'number' && body.expectedTotalCents !== priced.totalCents) {
    return NextResponse.json({ error: 'The price has changed since you chose. Please check the new total.', totalCents: priced.totalCents, changed: true }, { status: 409 });
  }

  const pkg = catalog.packages.find((p) => p.key === quote.package_key)!;
  const lineItems: OrderSnapshot = {
    lines: priced.lines,
    timeline: packageTimeline(pkg),
    details: { ...details, acceptedAt: new Date().toISOString(), termsVersion: TERMS_VERSION },
  };

  // Same quote, same order: a second attempt after a cancelled payment reuses the first company and order.
  const existing = quote.order_id ? (await db.select().from(orders).where(eq(orders.id, quote.order_id)).limit(1))[0] : undefined;
  if (existing?.payment_status === 'paid' || existing?.payment_status === 'refunded') {
    return NextResponse.json({ error: 'This order has already been paid.' }, { status: 409 });
  }
  // The earlier checkout must not stay payable: it could charge a second time, or an old total.
  if (existing?.stripe_session_id && !(await closeCheckoutSession(existing.stripe_session_id))) {
    return NextResponse.json({ error: 'Your earlier payment is being confirmed. Check your dashboard in a few minutes.' }, { status: 409 });
  }

  // Not yet chosen: the three name options are the client's first dashboard task after payment.
  const draft = { company_name: `${details.legalName} (name to be confirmed)`, business_activity: details.businessActivity };

  const { order, company } = await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ full_name: details.legalName, email: details.email, country_of_residence: details.countryOfResidence, updated_at: new Date() })
      .where(eq(users.id, user.id));

    let order: typeof orders.$inferSelect;
    let company: typeof companies.$inferSelect;
    if (existing) {
      [company] = await tx.update(companies).set({ ...draft, updated_at: new Date() }).where(eq(companies.id, existing.company_id)).returning();
      // The old session id is cleared so its "expired" event cannot mark this order failed.
      [order] = await tx
        .update(orders)
        .set({ amount_total: priced.totalCents, currency: priced.currency, line_items: lineItems, payment_status: 'unpaid', stripe_session_id: null })
        .where(eq(orders.id, existing.id))
        .returning();
    } else {
      [company] = await tx
        .insert(companies)
        .values({ ...draft, user_id: user.id, jurisdiction: quote.jurisdiction as typeof companies.$inferInsert.jurisdiction, tier: pkg.tier, package_key: pkg.key, status: 'lead' })
        .returning();
      [order] = await tx
        .insert(orders)
        .values({ user_id: user.id, company_id: company.id, order_type: 'new_formation', amount_total: priced.totalCents, currency: priced.currency, payment_status: 'unpaid', line_items: lineItems })
        .returning();
      await tx.update(quotes).set({ user_id: user.id, order_id: order.id }).where(and(eq(quotes.id, quote.id)));
    }

    // Append-only record of what was accepted, committed before the client can pay.
    for (const [consentType, document, url] of [
      ['terms_of_service', 'terms of service', termsUrl()],
      ['engagement_agreement', 'engagement agreement', engagementUrl()],
    ]) {
      await recordConsent(
        {
          userId: user.id,
          consentType,
          consentText: `Accepted the ${document} (${url}), version ${TERMS_VERSION}, for order ${order.id}.`,
          ipAddress: clientIp(request),
          userAgent: request.headers.get('user-agent'),
        },
        tx,
      );
    }
    await recordAudit(tx, actor, {
      action: 'order.terms_accepted',
      entityType: 'order',
      entityId: order.id,
      companyId: company.id,
      details: { termsVersion: TERMS_VERSION, amount: priced.totalCents, currency: priced.currency },
    });
    return { order, company };
  });

  const origin = request.headers.get('origin') || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3005';
  const stripeSession = await createCheckoutSession({
    orderId: order.id,
    companyId: company.id,
    amount: priced.totalCents,
    currency: priced.currency,
    customerEmail: details.email,
    companyName: company.company_name,
    lines: priced.lines.map((l) => ({ name: l.option ? `${l.name} (${l.option})` : l.name, unitAmount: l.unitCents, quantity: l.quantity })),
    successUrl: `${origin}/dashboard/confirmation?order=${order.id}`,
    cancelUrl: `${origin}/start/${quote.jurisdiction}/order?quote=${quote.id}`,
  });
  await db.update(orders).set({ stripe_session_id: stripeSession.id }).where(eq(orders.id, order.id));

  captureServerEvent(user.id, 'checkout_started', { jurisdiction: quote.jurisdiction, package: quote.package_key, amount: priced.totalCents / 100 });
  return NextResponse.json({ url: stripeSession.url });
}
