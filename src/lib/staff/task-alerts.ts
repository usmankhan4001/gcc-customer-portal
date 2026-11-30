/** Overdue task alerts, run by the daily reminders job. */

import { and, asc, eq, inArray, isNull, lt, ne } from 'drizzle-orm';
import { db } from '@/lib/db';
import { companies, tasks, users, type Task } from '@/lib/db/schema';
import type { ClientMessage } from '@/lib/notify/events';
import { deliverClientMessage, queueClientMessage } from '@/lib/notify/send';
import { toStaffRole } from './roles';
import { canSeeTask, isOverdue, STAFF_DB_ROLES, type Assigned } from './tasks';
import { formatDate } from './ui';

export function overdueMessage(task: Pick<Task, 'id' | 'title' | 'due_at'>, now: Date): ClientMessage {
  return {
    title: 'Overdue task',
    message: `"${task.title}" was due on ${formatDate(task.due_at)} and is not marked done.`,
    type: 'action_required',
    category: 'system',
    link: '/admin/tasks?show=overdue',
    channels: ['email', 'in_portal'],
    // One key per task per UTC day, whoever receives it: the task cannot alert twice in a day.
    dedupeKey: `task-overdue:${task.id}:${now.toISOString().slice(0, 10)}`,
  };
}

/**
 * One alert per overdue task per day, to one person: the owner, else the company's assigned staff member, else
 * the longest-standing Super Admin or Operations account. Only someone who may see the task is told.
 */
export async function runTaskAlerts(now = new Date()) {
  const open = await db.select().from(tasks).where(and(isNull(tasks.done_at), lt(tasks.due_at, now)));
  const due = open.filter((t) => isOverdue(t, now));
  const result = { due: due.length, sent: 0, alreadySent: 0, failed: 0, noRecipient: 0 };
  if (!due.length) return result;

  const staff = await db
    .select({ id: users.id, role: users.role, status: users.account_status })
    .from(users)
    .where(and(eq(users.account_status, 'active'), inArray(users.role, [...STAFF_DB_ROLES])))
    .orderBy(asc(users.created_at));
  const owned = await db
    .select({ id: companies.id, userId: companies.user_id, assignedTo: companies.assigned_to })
    .from(companies)
    .where(ne(companies.status, 'lead'));
  const assigned = (staffId: string): Assigned => {
    const mine = owned.filter((c) => c.assignedTo === staffId);
    return { companyIds: new Set(mine.map((c) => c.id)), clientIds: new Set(mine.map((c) => c.userId)) };
  };
  const supervisors = staff.filter((s) => ['super_admin', 'operations'].includes(toStaffRole(s.role) ?? '')).map((s) => s.id);

  for (const task of due) {
    try {
      const candidates = [task.owner_id, owned.find((c) => c.id === task.company_id)?.assignedTo, ...supervisors];
      const to = candidates
        .map((id) => staff.find((s) => s.id === id && s.status === 'active'))
        .find((person) => !!person && canSeeTask(person.role, person.id, task, assigned(person.id)));
      if (!to) {
        result.noRecipient++;
        continue;
      }
      const delivery = await queueClientMessage(db, to.id, overdueMessage(task, now));
      if (!delivery) {
        result.alreadySent++;
        continue;
      }
      await deliverClientMessage(delivery);
      result.sent++;
    } catch (error) {
      result.failed++;
      console.error('[task-alerts] could not alert for task', task.id, error);
    }
  }
  return result;
}
