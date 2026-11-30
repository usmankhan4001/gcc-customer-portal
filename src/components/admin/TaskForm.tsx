'use client';

import { useState } from 'react';
import { StatusNote } from './StatusNote';
import { useStaffAction } from './useStaffAction';

interface Props {
  owners: Array<{ id: string; name: string }>;
  me: string;
  companies: Array<{ id: string; name: string }>;
  /** Set on a client record: the task is about this client even when no company is chosen. */
  clientId?: string;
}

export function TaskForm({ owners, me, companies, clientId }: Props) {
  const { busy, note, run } = useStaffAction();
  const empty = { title: '', notes: '', dueDate: '', ownerId: me, companyId: '' };
  const [task, setTask] = useState(empty);
  const field = (key: keyof typeof empty) => ({
    value: task[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setTask({ ...task, [key]: e.target.value }),
  });

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (await run('/api/admin/tasks', 'POST', { ...task, clientId }, () => 'Task added.')) setTask(empty);
  }

  return (
    <details className="card" style={{ marginBottom: 'var(--space-4)' }}>
      <summary style={{ minHeight: 44, cursor: 'pointer', fontWeight: 600 }}>Add a task</summary>
      <form className="admin-form-stack" onSubmit={add}>
        <label className="field"><span>Title</span><input type="text" {...field('title')} minLength={3} maxLength={120} required /></label>
        <label className="field"><span>Details (optional)</span><textarea {...field('notes')} rows={3} maxLength={3000} /></label>
        <label className="field"><span>Due date</span><input type="date" {...field('dueDate')} required /></label>
        <label className="field">
          <span>Owner</span>
          <select {...field('ownerId')}>
            {owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Company (optional)</span>
          <select {...field('companyId')}>
            <option value="">None</option>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <StatusNote note={note} />
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving...' : 'Add task'}</button>
      </form>
    </details>
  );
}
