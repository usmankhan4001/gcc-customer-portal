import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { companies } from '@/lib/db/schema';
import { getServerSession } from '@/lib/session';
import { companyDetailsOpen, parseCompanyTask } from '@/lib/catalog/order';
import { recordAudit } from '@/lib/staff/audit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST /api/companies/:id/details { companyNames: [3], businessActivity } - the client's first dashboard task. Owner only. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: 'Please sign in to continue.' }, { status: 401 });
  const { id } = await params;
  const [company] = UUID.test(id) ? await db.select().from(companies).where(eq(companies.id, id)).limit(1) : [];
  if (!company || company.user_id !== session.userId) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const parsed = parseCompanyTask(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.message }, { status: 400 });
  if (!companyDetailsOpen(company)) {
    return NextResponse.json({ error: 'These details can no longer be changed here. Contact support.' }, { status: 409 });
  }

  await db.transaction(async (tx) => {
    await tx
      .update(companies)
      .set({ name_options: parsed.names, business_activity: parsed.businessActivity, company_name: parsed.names[0], updated_at: new Date() })
      .where(eq(companies.id, company.id));
    await recordAudit(tx, { userId: session.userId, name: null, role: 'client' }, {
      action: 'company.details_submitted',
      entityType: 'company',
      entityId: company.id,
      companyId: company.id,
      details: { names: parsed.names },
    });
  });
  return NextResponse.json({ success: true });
}
