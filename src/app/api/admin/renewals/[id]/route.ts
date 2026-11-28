import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { renewals } from '@/lib/db/schema';
import { recordAudit } from '@/lib/staff/audit';
import { clientCompany } from '@/lib/staff/client';
import { parseRenewalDate } from '@/lib/staff/requests';
import { requireStaff } from '@/lib/staff/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** What staff may set by hand. `upcoming` reopens one that was closed by mistake. */
const STATUSES = ['upcoming', 'paid', 'renewed'] as const;

type Params = { params: Promise<{ id: string }> };

/** PATCH /api/admin/renewals/:id  { status } or { dueDate } */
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
  if (!status === !dueDate) return NextResponse.json({ error: 'Choose a new status or a new due date.' }, { status: 400 });

  const result = await db.transaction(async (tx) => {
    const [renewal] = await tx.select().from(renewals).where(eq(renewals.id, id)).for('update').limit(1);
    if (!renewal) return { ok: false as const, status: 404 as const, error: 'Not found' };
    const found = await clientCompany(tx, staff, renewal.company_id, 'renewals.manage');
    if (!found.ok) return found;
    const change = status ? { status } : { due_date: dueDate!, renewal_year: dueDate!.getUTCFullYear() };
    await tx.update(renewals).set(change).where(eq(renewals.id, id));
    await recordAudit(tx, staff, {
      action: 'renewal.updated',
      entityType: 'company',
      entityId: renewal.company_id,
      companyId: renewal.company_id,
      details: status
        ? { renewalId: id, from: renewal.status, to: status }
        : { renewalId: id, from: renewal.due_date.toISOString().slice(0, 10), to: dueDate!.toISOString().slice(0, 10) },
    });
    return { ok: true as const };
  });

  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ saved: true });
}
