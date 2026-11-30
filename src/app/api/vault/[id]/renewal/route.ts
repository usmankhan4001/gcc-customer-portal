import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { companies, documents, tasks } from '@/lib/db/schema';
import { getServerSession } from '@/lib/session';
import { rateLimit } from '@/lib/rate-limit';
import { recordAudit } from '@/lib/staff/audit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (error: string, status: number) => NextResponse.json({ error }, { status });

/**
 * POST /api/vault/:id/renewal  "Renew this with us": one staff task per document and expiry date.
 * No price or due date is set here: neither is configured, so staff quote it.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession();
  if (!session) return bad('Unauthorized', 401);
  const { id } = await params;
  if (!UUID.test(id)) return bad('Not found', 404);

  const [document] = await db.select().from(documents).where(eq(documents.id, id)).limit(1);
  if (!document || document.user_id !== session.userId || document.status !== 'active') return bad('Not found', 404);
  if (!rateLimit(`renewal-request:${session.userId}`, 20, 60 * 60 * 1000)) return bad('Too many requests. Try again later.', 429);

  const [company] = document.company_id
    ? await db.select({ assigned_to: companies.assigned_to }).from(companies).where(eq(companies.id, document.company_id)).limit(1)
    : [];
  const expiry = document.expiry_date?.toISOString().slice(0, 10);

  const created = await db.transaction(async (tx) => {
    const [task] = await tx
      .insert(tasks)
      .values({
        kind: 'renewal_request',
        title: `Renewal request: ${document.file_name}`,
        notes: `The client asked us to renew this document. ${expiry ? `Expiry date they entered: ${expiry}.` : 'They have not entered an expiry date.'} Send them a price before starting any work.`,
        company_id: document.company_id,
        user_id: session.userId,
        owner_id: company?.assigned_to ?? null,
        created_by: session.userId,
        dedupe_key: `renewal_request:${id}:${expiry ?? 'none'}`,
      })
      .onConflictDoNothing()
      .returning({ id: tasks.id });
    if (!task) return false;
    await recordAudit(tx, { userId: session.userId, name: session.email || null, role: session.role }, {
      action: 'document.renewal_requested',
      entityType: 'document',
      entityId: id,
      companyId: document.company_id,
      details: { fileName: document.file_name, taskId: task.id },
    });
    return true;
  });
  return NextResponse.json({ requested: true, alreadyRequested: !created });
}
