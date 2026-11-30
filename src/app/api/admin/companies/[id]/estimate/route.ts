import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { companies } from '@/lib/db/schema';
import { deliverClientMessage, queueClientMessage } from '@/lib/notify/send';
import { recordAudit } from '@/lib/staff/audit';
import { clientCompany } from '@/lib/staff/client';
import { estimateMessage, parseEstimate, sameEstimate } from '@/lib/staff/estimate';
import { CLOSED_STAGES } from '@/lib/staff/queries';
import { requireStaff } from '@/lib/staff/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ id: string }> };

/** POST /api/admin/companies/:id/estimate  { date: 'YYYY-MM-DD' | null }: set or clear the estimated completion date. */
export async function POST(request: NextRequest, { params }: Params) {
  const staff = await requireStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || body.date === undefined) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  const now = new Date();
  const parsed = parseEstimate(body.date, now);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const result = await db.transaction(async (tx) => {
    // Locked, so two saves of the same date cannot both count as a change.
    await tx.select({ id: companies.id }).from(companies).where(eq(companies.id, id)).for('update');
    const found = await clientCompany(tx, staff, id, 'stage.change');
    if (!found.ok) return found;
    const { company } = found;
    if ((CLOSED_STAGES as readonly string[]).includes(company.stage)) {
      return { ok: false as const, status: 409 as const, error: 'This application is finished, so it has no estimate to set.' };
    }
    const from = company.estimated_completion_at;
    if (sameEstimate(from, parsed.value)) return { ok: true as const, changed: false, delivery: null };
    await tx
      .update(companies)
      .set({ estimated_completion_at: parsed.value, estimate_updated_at: now, updated_at: now })
      .where(eq(companies.id, id));
    await recordAudit(tx, staff, {
      action: 'estimate.changed',
      entityType: 'company',
      entityId: id,
      companyId: id,
      details: { from: from?.toISOString().slice(0, 10) ?? null, to: parsed.value?.toISOString().slice(0, 10) ?? null },
    });
    const message = estimateMessage({ id, name: company.company_name }, from, parsed.value, now);
    return { ok: true as const, changed: true, delivery: await queueClientMessage(tx, company.user_id, message) };
  });

  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  if (result.delivery) await deliverClientMessage(result.delivery);
  return NextResponse.json({ changed: result.changed });
}
