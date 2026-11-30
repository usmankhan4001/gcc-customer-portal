import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { orders, renewals } from '@/lib/db/schema';
import { CheckoutBusyError, releaseCheckout } from '@/lib/billing/renewal';
import { can } from '@/lib/staff/roles';
import { recordAudit } from '@/lib/staff/audit';
import { clientCompany } from '@/lib/staff/client';
import { parseRenewalDate, parseRenewalFee } from '@/lib/staff/requests';
import { requireStaff } from '@/lib/staff/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** What staff may set by hand. `upcoming` reopens one that was closed by mistake. */
const STATUSES = ['upcoming', 'paid', 'renewed'] as const;

type Params = { params: Promise<{ id: string }> };

/**
 * PATCH /api/admin/renewals/:id  { status } or { dueDate } or { fee } (dollars, empty clears; needs prices.edit).
 * Closing a renewal or changing its fee first closes the client's open checkout.
 */
export async function PATCH(request: NextRequest, { params }: Params) {
  const staff = await requireStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }
  const status = STATUSES.find((s) => s === body.status);
  const dueDate = parseRenewalDate(body.dueDate, new Date());
  const fee = 'fee' in body ? parseRenewalFee(body.fee) : null;
  if (fee && !fee.ok) return NextResponse.json({ error: fee.error }, { status: 400 });
  if ([status, dueDate, fee].filter(Boolean).length !== 1) {
    return NextResponse.json({ error: 'Choose a new status, a new due date or a fee.' }, { status: 400 });
  }
  if (fee && !can(staff.dbRole, 'prices.edit')) return NextResponse.json({ error: 'Only a Super Admin can set a fee.' }, { status: 403 });

  const change = () => db.transaction(async (tx) => {
    const [renewal] = await tx.select().from(renewals).where(eq(renewals.id, id)).for('update').limit(1);
    if (!renewal) return { ok: false as const, status: 404 as const, error: 'Not found' };
    const found = await clientCompany(tx, staff, renewal.company_id, 'renewals.manage');
    if (!found.ok) return found;
    if (fee && (renewal.status === 'paid' || renewal.status === 'renewed')) {
      return { ok: false as const, status: 409 as const, error: 'This renewal is closed. Reopen it before changing the fee.' };
    }
    if (renewal.order_id && (fee || status === 'paid' || status === 'renewed')) {
      const [order] = await tx.select().from(orders).where(eq(orders.id, renewal.order_id)).limit(1);
      if (order) await releaseCheckout(tx, order);
    }
    const values = status
      ? { status }
      : fee
        ? { fee_cents: fee.value }
        : { due_date: dueDate!, renewal_year: dueDate!.getUTCFullYear() };
    await tx.update(renewals).set(values).where(eq(renewals.id, id));
    await recordAudit(tx, staff, {
      action: 'renewal.updated',
      entityType: 'company',
      entityId: renewal.company_id,
      companyId: renewal.company_id,
      details: status
        ? { renewalId: id, from: renewal.status, to: status }
        : fee
          ? { renewalId: id, feeFrom: renewal.fee_cents, fee: fee.value }
          : { renewalId: id, from: renewal.due_date.toISOString().slice(0, 10), to: dueDate!.toISOString().slice(0, 10) },
    });
    return { ok: true as const };
  });

  let result: Awaited<ReturnType<typeof change>>;
  try {
    result = await change();
  } catch (error) {
    if (error instanceof CheckoutBusyError) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error('[admin/renewals]', error);
    return NextResponse.json({ error: "Nothing was changed. The save failed, or the client's open payment page could not be closed. Try again." }, { status: 502 });
  }

  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ saved: true });
}
