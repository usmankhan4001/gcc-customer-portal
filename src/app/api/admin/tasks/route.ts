import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { companies, tasks } from '@/lib/db/schema';
import { recordAudit } from '@/lib/staff/audit';
import { visibleClient } from '@/lib/staff/client-record';
import { can, canOnClient } from '@/lib/staff/roles';
import { requireStaff } from '@/lib/staff/session';
import { ownerProblem, parseDueDate } from '@/lib/staff/tasks';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST /api/admin/tasks  { title, notes?, dueDate, ownerId?, companyId?, clientId? }  (owner defaults to you) */
export async function POST(request: NextRequest) {
  const staff = await requireStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!can(staff.dbRole, 'clients.view')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  const title = typeof body.title === 'string' ? body.title.replace(/\s+/g, ' ').trim() : '';
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  const dueAt = parseDueDate(body.dueDate, new Date());
  if (title.length < 3 || title.length > 120) return NextResponse.json({ error: 'Give the task a title (3 to 120 characters).' }, { status: 400 });
  if (notes.length > 3000) return NextResponse.json({ error: 'Keep the details to 3,000 characters.' }, { status: 400 });
  if (!dueAt) return NextResponse.json({ error: 'Choose a due date.' }, { status: 400 });
  const ids = [body.ownerId, body.companyId, body.clientId].map((v) => (v === undefined || v === null || v === '' ? null : String(v)));
  if (ids.some((v) => v && !UUID.test(v))) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  const [ownerId, companyId, clientId] = ids;

  const result = await db.transaction(async (tx) => {
    // A chosen company decides which client the task is about.
    let userId = clientId;
    if (companyId) {
      const [company] = await tx
        .select({ userId: companies.user_id, assignedTo: companies.assigned_to, status: companies.status })
        .from(companies)
        .where(eq(companies.id, companyId))
        .limit(1);
      if (!company || company.status === 'lead' || !canOnClient(staff.dbRole, 'clients.view', staff.userId, company.assignedTo)) {
        return { status: 404 as const, error: 'Not found' };
      }
      userId = company.userId;
    } else if (clientId && !(await visibleClient(tx, staff, clientId))) {
      return { status: 404 as const, error: 'Not found' };
    }
    const owner = ownerId ?? staff.userId;
    const ref = { company_id: companyId, user_id: userId, lead_id: null, owner_id: owner, created_by: staff.userId };
    const problem = await ownerProblem(tx, owner, ref);
    if (problem) return { status: 409 as const, error: problem };
    const [task] = await tx
      .insert(tasks)
      .values({ ...ref, title, notes: notes || null, due_at: dueAt })
      .returning({ id: tasks.id });
    await recordAudit(tx, staff, {
      action: 'task.created',
      entityType: 'task',
      entityId: task.id,
      companyId,
      details: { title, ownerId: owner, dueDate: dueAt.toISOString().slice(0, 10) },
    });
    return { status: 200 as const, id: task.id };
  });

  if (result.status === 200) return NextResponse.json({ id: result.id });
  return NextResponse.json({ error: result.error }, { status: result.status });
}
