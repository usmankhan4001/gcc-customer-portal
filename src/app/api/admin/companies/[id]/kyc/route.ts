import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { companies } from '@/lib/db/schema';
import { deliverClientMessage, queueClientMessage } from '@/lib/notify/send';
import { recordAudit } from '@/lib/staff/audit';
import { clientCompany } from '@/lib/staff/client';
import { kycCompleteMessage } from '@/lib/staff/kyc';
import { requireStaff } from '@/lib/staff/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/admin/companies/:id/kyc  { completed: boolean, reference?, reason? }
 * Records the result of the official identity check. Documents are reviewed one by one elsewhere.
 */
export async function POST(request: NextRequest, { params }: Params) {
  const staff = await requireStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.completed !== 'boolean') return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  const completed = body.completed;
  const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (reference.length > 100) return NextResponse.json({ error: 'Keep the reference under 100 characters.' }, { status: 400 });
  if (!completed && (reason.length < 5 || reason.length > 500)) {
    return NextResponse.json({ error: 'Say why the check is being reopened (5 to 500 characters).' }, { status: 400 });
  }

  const result = await db.transaction(async (tx) => {
    await tx.select({ id: companies.id }).from(companies).where(eq(companies.id, id)).for('update');
    const found = await clientCompany(tx, staff, id, 'documents.review');
    if (!found.ok) return found;
    const { company } = found;
    if (company.stage === 'cancelled' || company.stage === 'refunded') {
      return { ok: false as const, status: 409 as const, error: 'This application has ended.' };
    }
    if (company.official_kyc_completed === completed) return { ok: true as const, changed: false, delivery: null };
    const now = new Date();
    await tx
      .update(companies)
      .set({ official_kyc_completed: completed, ...(completed && reference ? { official_kyc_reference: reference } : {}), updated_at: now })
      .where(eq(companies.id, id));
    await recordAudit(tx, staff, {
      action: completed ? 'company.kyc_completed' : 'company.kyc_reopened',
      entityType: 'company',
      entityId: id,
      companyId: id,
      details: completed ? { reference: reference || null } : { reason },
    });
    const delivery = completed
      ? await queueClientMessage(tx, company.user_id, kycCompleteMessage({ id, name: company.company_name }, now))
      : null;
    return { ok: true as const, changed: true, delivery };
  });

  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  if (result.delivery) await deliverClientMessage(result.delivery);
  return NextResponse.json({ changed: result.changed });
}
