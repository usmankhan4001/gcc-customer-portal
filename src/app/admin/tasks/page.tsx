import Link from 'next/link';
import { redirect } from 'next/navigation';
import { asc, desc, isNotNull, isNull } from 'drizzle-orm';
import { PageHeader } from '@/components/admin/PageHeader';
import { TaskForm } from '@/components/admin/TaskForm';
import { TaskList } from '@/components/admin/TaskList';
import { db } from '@/lib/db';
import { tasks } from '@/lib/db/schema';
import { companyList } from '@/lib/staff/queries';
import { can } from '@/lib/staff/roles';
import { requireStaffPage } from '@/lib/staff/session';
import { assignedClients, canSeeTask, isOverdue, taskOwners, taskSubjects } from '@/lib/staff/tasks';

export const dynamic = 'force-dynamic';

const VIEWS = [
  { key: 'open', label: 'All open', empty: 'No open tasks.' },
  { key: 'mine', label: 'Mine', empty: 'You have no open tasks.' },
  { key: 'overdue', label: 'Overdue', empty: 'Nothing is overdue.' },
  { key: 'done', label: 'Done', empty: 'No finished tasks yet.' },
] as const;

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const staff = await requireStaffPage('/admin/tasks');
  if (!can(staff.dbRole, 'clients.view')) redirect('/admin/dashboard');
  const wanted = (await searchParams).show;
  const view = VIEWS.find((v) => v.key === wanted) ?? VIEWS[0];

  // shortcut: loads every open task (the 200 latest finished ones) and filters here; filter in SQL once there are thousands.
  const all =
    view.key === 'done'
      ? await db.select().from(tasks).where(isNotNull(tasks.done_at)).orderBy(desc(tasks.done_at)).limit(200)
      : await db.select().from(tasks).where(isNull(tasks.done_at)).orderBy(asc(tasks.due_at));
  const assigned = await assignedClients(db, staff.userId);
  const now = new Date();
  const rows = all.filter(
    (t) =>
      canSeeTask(staff.dbRole, staff.userId, t, assigned) &&
      (view.key !== 'mine' || t.owner_id === staff.userId) &&
      (view.key !== 'overdue' || isOverdue(t, now)),
  );
  const [owners, subjects, clients] = await Promise.all([taskOwners(), taskSubjects(rows, staff.dbRole), companyList(staff, { limit: 500 })]);

  return (
    <div className="wrap admin-page">
      <PageHeader eyebrow="Day to day" title="Tasks" subtitle="Soonest due first. An overdue task sends one alert a day." />
      <nav className="admin-actions" aria-label="Task views" style={{ marginBottom: 'var(--space-4)' }}>
        {VIEWS.map((v) => (
          <Link key={v.key} href={`/admin/tasks?show=${v.key}`} className={`btn ${view.key === v.key ? 'btn-primary' : ''}`} aria-current={view.key === v.key ? 'page' : undefined}>
            {v.label}
          </Link>
        ))}
      </nav>
      <TaskForm owners={owners} me={staff.userId} companies={clients.map((c) => ({ id: c.id, name: `${c.companyName} (${c.clientName ?? c.clientEmail ?? 'Client'})` }))} />
      <TaskList tasks={rows} subjects={subjects} owners={owners} empty={view.empty} />
    </div>
  );
}
