import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { eq } from 'drizzle-orm';
import { verifyToken } from '@/lib/auth';
import { getPresignedDownloadUrl } from '@/lib/r2';
import { db } from '@/lib/db';
import { documentAccessLog, documents } from '@/lib/db/schema';
import { recordAudit } from '@/lib/staff/audit';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const cookieStore = await cookies();
  const token = cookieStore.get('gcc_session')?.value;
  const session = token ? await verifyToken(token) : null;
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const [document] = await db.select().from(documents).where(eq(documents.id, id)).limit(1);
  // The owner only. Staff open documents through /api/admin/documents/:id/view, which checks and records it.
  if (!document || document.user_id !== session.userId) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // Log first: if the log cannot be written, no link is issued.
  await db.transaction(async (tx) => {
    await recordAudit(tx, { userId: session.userId, name: session.email || null, role: session.role }, {
      action: 'document.downloaded',
      entityType: 'document',
      entityId: document.id,
      companyId: document.company_id,
      details: { fileName: document.file_name, category: document.category },
    });
    await tx.insert(documentAccessLog).values({ document_id: document.id, accessed_by: session.userId, action: 'downloaded' });
  });

  const url = await getPresignedDownloadUrl(document.r2_key);

  return NextResponse.json({ url });
}
