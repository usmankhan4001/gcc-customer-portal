import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { auditEvents } from '@/lib/db/schema';
import { RESTRICTED, SCREENED } from '@/lib/orders/screening';
import { recordAudit } from '@/lib/staff/audit';
import { can } from '@/lib/staff/roles';
import { requireStaff } from '@/lib/staff/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ id: string }> };

/** POST /api/admin/orders/:quoteId/screened: a person has dealt with an order stopped for its industry. */
export async function POST(_request: Request, { params }: Params) {
  const staff = await requireStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!can(staff.dbRole, 'orders.screen')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const [stopped] = await db
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(and(eq(auditEvents.action, RESTRICTED), eq(auditEvents.entity_id, id)))
    .limit(1);
  if (!stopped) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  await recordAudit(db, staff, { action: SCREENED, entityType: 'order', entityId: id });
  return NextResponse.json({ saved: true });
}
