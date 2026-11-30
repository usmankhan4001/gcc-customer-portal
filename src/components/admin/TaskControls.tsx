'use client';

import { useState } from 'react';
import { StatusNote } from './StatusNote';
import { useStaffAction } from './useStaffAction';

interface Props {
  taskId: string;
  title: string;
  ownerId: string;
  dueDate: string;
  done: boolean;
  owners: Array<{ id: string; name: string }>;
}

/** Owner, due date and done for one task. */
export function TaskControls({ taskId, title, ownerId, dueDate, done, owners }: Props) {
  const { busy, note, run } = useStaffAction();
  const [owner, setOwner] = useState(ownerId);
  const [due, setDue] = useState(dueDate);
  const url = `/api/admin/tasks/${taskId}`;
  const changes = { ...(owner !== ownerId ? { ownerId: owner || null } : {}), ...(due !== dueDate && due ? { dueDate: due } : {}) };

  return (
    <div className="admin-actions">
      <select value={owner} onChange={(e) => setOwner(e.target.value)} aria-label={`Owner of ${title}`} style={{ minHeight: 44 }}>
        <option value="">Unassigned</option>
        {/* An owner who has since been disabled still shows as the current one. */}
        {ownerId && !owners.some((o) => o.id === ownerId) && <option value={ownerId}>Former staff member</option>}
        {owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
      <input type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label={`Due date of ${title}`} style={{ minHeight: 44 }} />
      <button type="button" className="btn" disabled={busy || !Object.keys(changes).length} onClick={() => run(url, 'PATCH', changes, () => 'Saved.')}>
        Save
      </button>
      <button type="button" className={done ? 'btn' : 'btn btn-primary'} disabled={busy} onClick={() => run(url, 'PATCH', { done: !done }, () => 'Saved.')}>
        {done ? 'Reopen' : 'Mark done'}
      </button>
      <StatusNote note={note} />
    </div>
  );
}
