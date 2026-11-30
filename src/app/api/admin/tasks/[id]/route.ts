import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { tasks } from '@/lib/db/schema';
import { recordAudit } from '@/lib/staff/audit';
import { can } from '@/lib/staff/roles';
import { requireStaff } from '@/lib/staff/session';
import { assignedClients, canSeeTask, ownerProblem, parseDueDate } from '@/lib/staff/tasks';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ id: string }> };

/** PATCH /api/admin/tasks/:id  { done?: boolean, ownerId?: string | null, dueDate?: 'YYYY-MM-DD' } */
export async function PATCH(request: NextRequest, { params }: Params) {
  const staff = await requireStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!can(staff.dbRole, 'clients.view')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });

  const { done, ownerId, dueDate } = body;
  if (done !== undefined && typeof done !== 'boolean') return NextResponse.json({ error: 'done must be true or false' }, { status: 400 });
  if (ownerId !== undefined && ownerId !== null && !(typeof ownerId === 'string' && UUID.test(ownerId))) {
    return NextResponse.json({ error: 'ownerId must be a user id or null' }, { status: 400 });
  }
  const dueAt = dueDate === undefined ? undefined : parseDueDate(dueDate, new Date());
  if (dueAt === null) return NextResponse.json({ error: 'Choose a due date.' }, { status: 400 });
  if (done === undefined && ownerId === undefined && dueAt === undefined) {
    return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 });
  }

  const result = await db.transaction(async (tx) => {
    const [task] = await tx.select().from(tasks).where(eq(tasks.id, id)).for('update').limit(1);
    if (!task || !canSeeTask(staff.dbRole, staff.userId, task, await assignedClients(tx, staff.userId))) {
      return { status: 404 as const, error: 'Not found' };
    }
    if (typeof ownerId === 'string' && ownerId !== task.owner_id) {
      const problem = await ownerProblem(tx, ownerId, task);
      if (problem) return { status: 409 as const, error: problem };
    }
    await tx
      .update(tasks)
      .set({
        // Marking a finished task done again keeps the first time.
        ...(done === undefined ? {} : { done_at: done ? (task.done_at ?? new Date()) : null }),
        ...(ownerId === undefined ? {} : { owner_id: ownerId as string | null }),
        ...(dueAt === undefined ? {} : { due_at: dueAt }),
      })
      .where(eq(tasks.id, id));
    await recordAudit(tx, staff, {
      action: done === true ? 'task.completed' : done === false ? 'task.reopened' : 'task.updated',
      entityType: 'task',
      entityId: id,
      companyId: task.company_id,
      details: { title: task.title, ...(ownerId === undefined ? {} : { ownerId }), ...(dueAt ? { dueDate } : {}) },
    });
    return { status: 200 as const };
  });

  if (result.status === 200) return NextResponse.json({ ok: true });
  return NextResponse.json({ error: result.error }, { status: result.status });
}
