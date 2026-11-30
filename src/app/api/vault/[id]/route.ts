import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { documents } from '@/lib/db/schema';
import { getServerSession } from '@/lib/session';
import { recordAudit } from '@/lib/staff/audit';
import { parseExpiry } from '@/lib/vault/rules';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** PATCH /api/vault/:id  { expiry_date: "YYYY-MM-DD" | null }  The owner records when a document expires. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession();
  if (!session) return bad('Unauthorized', 401);
  const { id } = await params;
  if (!UUID.test(id)) return bad('Not found', 404);

  const body = await request.json().catch(() => null);
  if (!body || !('expiry_date' in body)) return bad('expiry_date is required');
  const expiry = parseExpiry(body.expiry_date);
  if (expiry === 'invalid') return bad('Enter the expiry date as a real date.');

  const [document] = await db.select().from(documents).where(eq(documents.id, id)).limit(1);
  if (!document || document.user_id !== session.userId || document.status !== 'active') return bad('Not found', 404);

  await db.transaction(async (tx) => {
    await tx.update(documents).set({ expiry_date: expiry }).where(eq(documents.id, id));
    await recordAudit(tx, { userId: session.userId, name: session.email || null, role: session.role }, {
      action: 'document.expiry_set',
      entityType: 'document',
      entityId: id,
      companyId: document.company_id,
      details: { fileName: document.file_name, expiryDate: expiry?.toISOString().slice(0, 10) ?? null },
    });
  });
  return NextResponse.json({ expiry_date: expiry });
}
