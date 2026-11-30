import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { documents, shareableLinks } from '@/lib/db/schema';
import { getServerSession } from '@/lib/session';
import { recordAudit } from '@/lib/staff/audit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (error: string, status: number) => NextResponse.json({ error }, { status });

/** DELETE /api/vault/share/:id withdraws a link. Only the person who made it may. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession();
  if (!session) return bad('Unauthorized', 401);
  const { id } = await params;
  if (!UUID.test(id)) return bad('Not found', 404);

  const [link] = await db.select().from(shareableLinks).where(eq(shareableLinks.id, id)).limit(1);
  if (!link || link.created_by !== session.userId) return bad('Not found', 404);

  if (!link.revoked) {
    // For the audit row, so the withdrawal shows on the same company timeline as the sharing.
    const [document] = await db.select().from(documents).where(eq(documents.id, link.document_id)).limit(1);
    await db.transaction(async (tx) => {
      await tx.update(shareableLinks).set({ revoked: true }).where(eq(shareableLinks.id, id));
      await recordAudit(tx, { userId: session.userId, name: session.email || null, role: session.role }, {
        action: 'document.share_revoked',
        entityType: 'document',
        entityId: link.document_id,
        companyId: document?.company_id,
        details: { linkId: id, fileName: document?.file_name },
      });
    });
  }
  return NextResponse.json({ revoked: true });
}
