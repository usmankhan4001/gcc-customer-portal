/** Staff tasks: who may see and own one, and the rules for what staff type in. */

import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { db } from '@/lib/db';
import { companies, leads, users, type Task } from '@/lib/db/schema';
import { DAY_MS } from '@/lib/notify/due';
import { parseRenewalDate } from './requests';
import { accessFor, can, STAFF_ROLES } from './roles';

export const TASK_KIND_LABEL: Record<string, string> = {
  general: 'General',
  follow_up: 'Follow-up',
  booking: 'Booking',
  renewal_request: 'Renewal request',
  import_review: 'Import review',
};

/** Every database role that is a staff account, legacy ones included. */
export const STAFF_DB_ROLES = [...STAFF_ROLES, 'admin', 'staff'] as const;

type Exec = Pick<typeof db, 'select'>;
export type TaskRef = Pick<Task, 'company_id' | 'user_id' | 'lead_id' | 'owner_id' | 'created_by'>;
export interface Assigned {
  companyIds: Set<string>;
  clientIds: Set<string>;
}

/** The companies and clients assigned to one staff member. */
export async function assignedClients(exec: Exec, staffId: string): Promise<Assigned> {
  const rows = await exec
    .select({ id: companies.id, userId: companies.user_id, assignedTo: companies.assigned_to })
    .from(companies)
    .where(and(eq(companies.assigned_to, staffId), ne(companies.status, 'lead')));
  const mine = rows.filter((r) => r.assignedTo === staffId);
  return { companyIds: new Set(mine.map((r) => r.id)), clientIds: new Set(mine.map((r) => r.userId)) };
}

/**
 * Roles that see every client see every task. A VA sees a task about an assigned company (or, with no company,
 * an assigned client); never one about a lead alone; and a task about nobody only if they own or created it.
 */
export function canSeeTask(dbRole: string, staffId: string, task: TaskRef, assigned: Assigned): boolean {
  const scope = accessFor(dbRole, 'clients.view');
  if (scope !== 'assigned') return scope === 'all';
  if (task.company_id) return assigned.companyIds.has(task.company_id);
  if (task.user_id) return assigned.clientIds.has(task.user_id);
  if (task.lead_id) return false;
  return task.owner_id === staffId || task.created_by === staffId;
}

export const isOverdue = (t: Pick<Task, 'due_at' | 'done_at'>, now: Date) => !t.done_at && !!t.due_at && t.due_at < now;

/** `YYYY-MM-DD` as the end of that day (UTC), so a task is overdue only once its due day has passed. */
export function parseDueDate(v: unknown, now: Date): Date | null {
  const day = parseRenewalDate(v, now);
  return day && new Date(day.getTime() + DAY_MS - 1);
}

/** Why this person cannot be given the task, or null when they can. */
export async function ownerProblem(exec: Exec, ownerId: string, task: TaskRef): Promise<string | null> {
  const [owner] = await exec
    .select({ role: users.role, status: users.account_status })
    .from(users)
    .where(eq(users.id, ownerId))
    .limit(1);
  if (!owner || owner.status !== 'active' || !can(owner.role, 'clients.view')) return 'Choose an active staff member who works with clients.';
  const assigned = await assignedClients(exec, ownerId);
  return canSeeTask(owner.role, ownerId, { ...task, owner_id: ownerId }, assigned) ? null : 'That person is not assigned to this client.';
}

/** Active staff who can own a task. */
export async function taskOwners(): Promise<Array<{ id: string; name: string }>> {
  const rows = await db
    .select({ id: users.id, name: users.full_name, email: users.email, role: users.role })
    .from(users)
    .where(and(eq(users.account_status, 'active'), inArray(users.role, [...STAFF_DB_ROLES])))
    .orderBy(asc(users.full_name));
  return rows.filter((r) => can(r.role, 'clients.view')).map((r) => ({ id: r.id, name: r.name ?? r.email ?? 'Staff' }));
}

export interface TaskSubject {
  label: string;
  href: string | null;
}

/** Who each task is about. Call only with tasks this person may see. */
export async function taskSubjects(rows: Task[], dbRole: string): Promise<Map<string, TaskSubject>> {
  const ids = (pick: (t: Task) => string | null) => [...new Set(rows.map(pick).filter((v): v is string => !!v))];
  const companyIds = ids((t) => t.company_id);
  const userIds = ids((t) => t.user_id);
  const leadIds = ids((t) => t.lead_id);
  const companyRows = companyIds.length
    ? await db.select({ id: companies.id, name: companies.company_name }).from(companies).where(inArray(companies.id, companyIds))
    : [];
  const userRows = userIds.length
    ? await db.select({ id: users.id, name: users.full_name, email: users.email }).from(users).where(inArray(users.id, userIds))
    : [];
  const leadRows = leadIds.length
    ? await db.select({ id: leads.id, email: leads.email, phone: leads.whatsapp_number }).from(leads).where(inArray(leads.id, leadIds))
    : [];

  return new Map(
    rows.map((t) => {
      const company = companyRows.find((c) => c.id === t.company_id);
      const client = userRows.find((u) => u.id === t.user_id);
      const lead = leadRows.find((l) => l.id === t.lead_id);
      const parts = [client && (client.name ?? client.email), company?.name, lead && `Lead: ${lead.email ?? lead.phone ?? 'no contact'}`].filter(Boolean);
      const href = client
        ? `/admin/clients/${client.id}`
        : company
          ? `/admin/companies/${company.id}`
          : lead && can(dbRole, 'reports.view')
            ? '/admin/leads'
            : null;
      return [t.id, { label: parts.join(' · '), href }];
    }),
  );
}
