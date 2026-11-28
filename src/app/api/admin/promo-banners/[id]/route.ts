import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { promoBanners } from '@/lib/db/schema';
import { requireAdmin } from '@/lib/admin-auth';
import { recordAudit } from '@/lib/staff/audit';

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const admin = await requireAdmin();
  if (!admin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { active } = await request.json();
  const banner = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(promoBanners)
      .set({ active: !!active })
      .where(eq(promoBanners.id, id))
      .returning();
    if (row) await recordAudit(tx, admin, { action: 'banner.updated', entityType: 'banner', entityId: id, details: { active: !!active } });
    return row;
  });

  if (!banner) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  return NextResponse.json({ banner });
}
