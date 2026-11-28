import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { jurisdictionPricing } from '@/lib/db/schema';
import { requireAdmin } from '@/lib/admin-auth';
import { recordAudit } from '@/lib/staff/audit';

export async function GET() {
  const admin = await requireAdmin();
  if (!admin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const rows = await db.select().from(jurisdictionPricing).orderBy(jurisdictionPricing.jurisdiction);
  return NextResponse.json({ pricing: rows });
}

export async function PATCH(request: Request) {
  const admin = await requireAdmin();
  if (!admin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id, price_usd } = await request.json();
  if (!id || typeof price_usd !== 'number' || price_usd < 0) {
    return NextResponse.json({ error: 'id and a non-negative price_usd (cents) are required' }, { status: 400 });
  }

  const updated = await db.transaction(async (tx) => {
    const [before] = await tx.select().from(jurisdictionPricing).where(eq(jurisdictionPricing.id, id)).limit(1);
    if (!before) return null;
    const [after] = await tx
      .update(jurisdictionPricing)
      .set({ price_usd, updated_by: admin.userId, updated_at: new Date() })
      .where(eq(jurisdictionPricing.id, id))
      .returning();
    await recordAudit(tx, admin, { action: 'pricing.updated', entityType: 'pricing', entityId: id, details: { from: before.price_usd, to: price_usd } });
    return after;
  });

  if (!updated) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  return NextResponse.json({ pricing: updated });
}
