/** Everything about one client for the staff client record, limited to what this staff member may see. */

import { and, desc, eq, inArray, ne, or } from 'drizzle-orm';
import { db } from '@/lib/db';
import { auditEvents, clientNotes, companies, documents, notifications, orders, tasks, users } from '@/lib/db/schema';
import { messageMentions } from './queries';
import { accessFor, canOnClient } from './roles';
import type { StaffSession } from './session';
import { COMPANY_STAGES, type CompanyStage } from './stages';
import { canSeeTask } from './tasks';

type Exec = Pick<typeof db, 'select'>;

/**
 * The client and the companies this person may see, or null (not found and not yours look the same).
 * A VA needs at least one assigned company. Unpaid drafts are never applications, so staff do not see them.
 */
export async function visibleClient(exec: Exec, staff: StaffSession, clientId: string) {
  const scope = accessFor(staff.dbRole, 'clients.view');
  if (!scope) return null;
  const [client] = await exec
    .select({
      id: users.id,
      name: users.full_name,
      email: users.email,
      phone: users.whatsapp_number,
      country: users.country_of_residence,
      role: users.role,
      status: users.account_status,
    })
    .from(users)
    .where(eq(users.id, clientId))
    .limit(1);
  if (!client) return null;
  const all = await exec
    .select()
    .from(companies)
    .where(and(eq(companies.user_id, clientId), ne(companies.status, 'lead')))
    .orderBy(desc(companies.created_at));
  const mine = all.filter((c) => c.status !== 'lead' && canOnClient(staff.dbRole, 'clients.view', staff.userId, c.assigned_to));
  if (!mine.length && (scope !== 'all' || client.role !== 'client')) return null;
  return { client, companies: mine, scope };
}

export async function loadClientRecord(staff: StaffSession, clientId: string) {
  const found = await visibleClient(db, staff, clientId);
  if (!found) return null;
  const ids = found.companies.map((c) => c.id);
  const mine = new Set(ids);
  const all = found.scope === 'all';
  /** A row about no company is visible only to roles that see every client. */
  const sees = (companyId: string | null) => (companyId ? mine.has(companyId) : all);

  const orderRows = await db.select().from(orders).where(eq(orders.user_id, clientId)).orderBy(desc(orders.created_at));
  const documentRows = await db.select().from(documents).where(eq(documents.user_id, clientId)).orderBy(desc(documents.created_at));
  const messageRows = await db
    .select()
    .from(notifications)
    .where(eq(notifications.user_id, clientId))
    .orderBy(desc(notifications.created_at))
    .limit(200);
  const noteRows = await db.select().from(clientNotes).where(eq(clientNotes.user_id, clientId)).orderBy(desc(clientNotes.created_at));
  const taskRows = await db
    .select()
    .from(tasks)
    .where(or(eq(tasks.user_id, clientId), ids.length ? inArray(tasks.company_id, ids) : undefined))
    .orderBy(tasks.due_at);
  const eventRows = await db
    .select()
    .from(auditEvents)
    .where(or(eq(auditEvents.entity_id, clientId), ids.length ? inArray(auditEvents.company_id, ids) : undefined))
    .orderBy(desc(auditEvents.created_at))
    .limit(300);

  const assigned = { companyIds: mine, clientIds: new Set(mine.size ? [clientId] : []) };
  return {
    ...found,
    orders: orderRows.filter((o) => sees(o.company_id)),
    documents: documentRows.filter((d) => sees(d.company_id)),
    messages: messageRows.filter((m) => all || ids.some((id) => messageMentions(m, id))),
    // A note about the client as a whole is for everyone who works with this client.
    notes: noteRows.filter((n) => !n.company_id || mine.has(n.company_id)),
    tasks: taskRows.filter((t) => canSeeTask(staff.dbRole, staff.userId, t, assigned)),
    events: eventRows.filter((e) => sees(e.company_id) || (!e.company_id && e.action === 'note.added')),
  };
}

/** The registration stages of one company, with when each was last entered (from the audit log). */
export function milestonesFor(
  company: { id: string; stage: string },
  events: Array<{ company_id: string | null; action: string; details: unknown; created_at: Date }>,
) {
  const current = COMPANY_STAGES.indexOf(company.stage as CompanyStage);
  // Newest first, so the first match is the latest time the stage was entered.
  const moves = events.filter((e) => e.company_id === company.id && e.action === 'stage.changed');
  return COMPANY_STAGES.map((stage, i) => ({
    stage,
    state: i < current ? ('done' as const) : i === current ? ('current' as const) : ('pending' as const),
    at: i <= current ? (moves.find((e) => (e.details as { to?: string } | null)?.to === stage)?.created_at ?? null) : null,
  }));
}
