import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { renewals } from '@/lib/db/schema';
import { RENEWAL_TYPE_LABEL } from '@/lib/admin-ui/renewals';
import { recordAudit } from '@/lib/staff/audit';
import { clientCompany } from '@/lib/staff/client';
import { parseRenewalDate, parseRenewalType } from '@/lib/staff/requests';
import { requireStaff } from '@/lib/staff/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ id: string }> };

/** POST /api/admin/companies/:id/renewals  { type, dueDate }: record a renewal so reminders run for it. */
export async function POST(request: NextRequest, { params }: Params) {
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
  const type = parseRenewalType(body.type);
  const dueDate = parseRenewalDate(body.dueDate, new Date());
  if (!type || !dueDate) return NextResponse.json({ error: 'Choose a renewal type and a due date.' }, { status: 400 });

  const result = await db.transaction(async (tx) => {
    const found = await clientCompany(tx, staff, id, 'renewals.manage');
    if (!found.ok) return found;
    const year = dueDate.getUTCFullYear();
    const [existing] = await tx
      .select({ id: renewals.id })
      .from(renewals)
      .where(and(eq(renewals.company_id, id), eq(renewals.renewal_type, type), eq(renewals.renewal_year, year)))
      .limit(1);
    if (existing) {
      return { ok: false as const, status: 409 as const, error: `${RENEWAL_TYPE_LABEL[type]} ${year} is already recorded. Change its date instead.` };
    }
    await tx.insert(renewals).values({ company_id: id, renewal_type: type, renewal_year: year, due_date: dueDate });
    await recordAudit(tx, staff, {
      action: 'renewal.added',
      entityType: 'company',
      entityId: id,
      companyId: id,
      details: { type, dueDate: dueDate.toISOString().slice(0, 10) },
    });
    return { ok: true as const };
  });

  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ added: true });
}
