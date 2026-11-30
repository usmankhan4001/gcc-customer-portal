import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { tasks } from '@/lib/db/schema';
import { parseCompanyImport } from '@/lib/companies/import';
import { rateLimit } from '@/lib/rate-limit';
import { getServerSession } from '@/lib/session';
import { recordAudit } from '@/lib/staff/audit';

/** POST /api/companies/import - "Bring your company". Creates one staff review task and no company record. */
export async function POST(request: Request) {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: 'Please sign in to continue.' }, { status: 401 });

  const parsed = parseCompanyImport(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.message }, { status: 400 });
  if (!rateLimit(`company-import:${session.userId}`, 5, 60 * 60 * 1000)) {
    return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 });
  }

  try {
    const created = await db.transaction(async (tx) => {
      const [task] = await tx
        .insert(tasks)
        .values({
          kind: 'import_review',
          title: parsed.title,
          notes: parsed.notes,
          user_id: session.userId,
          created_by: session.userId,
          // The same company sent twice by the same client is one task.
          dedupe_key: `import:${session.userId}:${parsed.dedupe}`,
        })
        .onConflictDoNothing({ target: tasks.dedupe_key })
        .returning({ id: tasks.id });
      if (task) {
        await recordAudit(tx, { userId: session.userId, name: session.email || null, role: session.role }, {
          action: 'company.import_requested',
          entityType: 'user',
          entityId: session.userId,
          details: { taskId: task.id, title: parsed.title },
        });
      }
      return !!task;
    });
    return NextResponse.json({ success: true, alreadySent: !created });
  } catch (error) {
    console.error('[companies/import] Error:', error);
    return NextResponse.json({ error: 'We could not save your company. Please try again.' }, { status: 500 });
  }
}
