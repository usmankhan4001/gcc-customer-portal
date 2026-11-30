import Link from 'next/link';
import { TaskControls } from './TaskControls';
import type { Task } from '@/lib/db/schema';
import { isOverdue, TASK_KIND_LABEL, type TaskSubject } from '@/lib/staff/tasks';
import { formatDate } from '@/lib/staff/ui';

interface Props {
  tasks: Task[];
  subjects: Map<string, TaskSubject>;
  owners: Array<{ id: string; name: string }>;
  empty: string;
}

export function TaskList({ tasks, subjects, owners, empty }: Props) {
  const now = new Date();
  if (!tasks.length) return <div className="admin-table-card"><div className="cl-empty"><p>{empty}</p></div></div>;
  return (
    <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 'var(--space-3)' }}>
      {tasks.map((t) => {
        const subject = subjects.get(t.id);
        return (
          <li key={t.id} className="card admin-form-stack" style={{ overflowWrap: 'anywhere' }}>
            <div>
              <strong>{t.title}</strong>{' '}
              <span className="badge badge-neutral">{TASK_KIND_LABEL[t.kind] ?? t.kind.replace(/_/g, ' ')}</span>{' '}
              {isOverdue(t, now) && <span className="badge badge-danger">Overdue</span>}
            </div>
            <div>
              {t.done_at ? `Done ${formatDate(t.done_at)} · ` : ''}
              {t.due_at ? `Due ${formatDate(t.due_at)}` : 'No due date'}
              {subject?.label && <> · {subject.href ? <Link href={subject.href}>{subject.label}</Link> : subject.label}</>}
            </div>
            {t.notes && <p className="admin-form-note" style={{ whiteSpace: 'pre-wrap' }}>{t.notes}</p>}
            <TaskControls
              key={`${t.owner_id}:${t.due_at?.getTime()}:${t.done_at?.getTime()}`}
              taskId={t.id}
              title={t.title}
              ownerId={t.owner_id ?? ''}
              dueDate={t.due_at?.toISOString().slice(0, 10) ?? ''}
              done={!!t.done_at}
              owners={owners}
            />
          </li>
        );
      })}
    </ul>
  );
}
