import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { companies, renewals, users } from '@/lib/db/schema';
import { canRemind } from '@/lib/admin-ui/renewals';
import { renewalMessage } from '@/lib/notify/events';
import { deliverClientMessage, queueClientMessage } from '@/lib/notify/send';
import { recordAudit } from '@/lib/staff/audit';
import { canOnClient } from '@/lib/staff/roles';
import { requireStaff } from '@/lib/staff/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ id: string }> };

/** POST /api/admin/renewals/:id/remind: send the renewal reminder now, at most once a day. */
export async function POST(_request: Request, { params }: Params) {
  const staff = await requireStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ renewal: renewals, company: companies, accountStatus: users.account_status })
      .from(renewals)
      .innerJoin(companies, eq(renewals.company_id, companies.id))
      .innerJoin(users, eq(companies.user_id, users.id))
      .where(eq(renewals.id, id))
      .limit(1);
    // Service messages go to the same people who may view the client (a VA: assigned clients only).
    if (!row || !canOnClient(staff.dbRole, 'clients.view', staff.userId, row.company.assigned_to)) {
      return { status: 404 as const, error: 'Not found' };
    }
    const { renewal, company } = row;
    if (!canRemind(renewal.status, company.status, company.stage) || row.accountStatus !== 'active') {
      return { status: 409 as const, error: 'This renewal does not need a reminder.' };
    }
    // A manual reminder always has a message, however far away the date is.
    const message = renewalMessage(
      { id, year: renewal.renewal_year, dueDate: renewal.due_date, type: renewal.renewal_type },
      { id: company.id, name: company.company_name },
      new Date(),
      true,
    )!;
    const delivery = await queueClientMessage(tx, company.user_id, message);
    if (!delivery) return { status: 409 as const, error: 'A reminder was already sent for this renewal today.' };
    await recordAudit(tx, staff, {
      action: 'reminder.sent',
      entityType: 'company',
      entityId: company.id,
      companyId: company.id,
      details: { title: message.title, key: message.dedupeKey },
    });
    return { status: 200 as const, delivery };
  });

  if (result.status !== 200) return NextResponse.json({ error: result.error }, { status: result.status });
  await deliverClientMessage(result.delivery);
  return NextResponse.json({ sent: true });
}
