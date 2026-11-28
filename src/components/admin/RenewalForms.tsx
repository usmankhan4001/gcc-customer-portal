'use client';

import { useState } from 'react';
import { RENEWAL_TYPES, RENEWAL_TYPE_LABEL } from '@/lib/admin-ui/renewals';
import { StatusNote } from './StatusNote';
import { useStaffAction } from './useStaffAction';

export function RenewalAddForm({ companyId }: { companyId: string }) {
  const { busy, note, run } = useStaffAction();
  const [type, setType] = useState<string>(RENEWAL_TYPES[0]);
  const [dueDate, setDueDate] = useState('');

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!window.confirm(`Record this renewal due ${dueDate}? The client is reminded automatically from this date.`)) return;
    if (await run(`/api/admin/companies/${companyId}/renewals`, 'POST', { type, dueDate }, () => 'Renewal recorded.')) setDueDate('');
  }

  return (
    <form className="card admin-form-stack" onSubmit={add} style={{ marginBottom: 'var(--space-4)' }}>
      <strong>Add a renewal</strong>
      <p className="admin-form-note">The client gets reminders 90, 60, 30 and 7 days before this date, on the day, and when it is overdue.</p>
      <label className="field">
        <span>Type</span>
        <select value={type} onChange={(e) => setType(e.target.value)}>
          {RENEWAL_TYPES.map((t) => <option key={t} value={t}>{RENEWAL_TYPE_LABEL[t]}</option>)}
        </select>
      </label>
      <label className="field">
        <span>Due date</span>
        <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required />
      </label>
      <StatusNote note={note} />
      <button type="submit" className="btn btn-primary" disabled={busy}>Add renewal</button>
    </form>
  );
}

export function RenewalActions({ renewalId, status, dueDate, label }: { renewalId: string; status: string; dueDate: string; label: string }) {
  const { busy, note, run } = useStaffAction();
  const [date, setDate] = useState(dueDate);
  const save = (body: unknown, ask: string) => {
    if (window.confirm(ask)) void run(`/api/admin/renewals/${renewalId}`, 'PATCH', body, () => 'Saved.');
  };
  const closed = status === 'paid' || status === 'renewed';

  return (
    <div className="admin-actions">
      <StatusNote note={note} />
      <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label={`Due date for ${label}`} />
      <button type="button" className="btn" disabled={busy || !date || date === dueDate} onClick={() => save({ dueDate: date }, `Move ${label} to ${date}?`)}>
        Change date
      </button>
      {status !== 'paid' && status !== 'renewed' && (
        <button type="button" className="btn" disabled={busy} onClick={() => save({ status: 'paid' }, `Mark ${label} as paid? Reminders stop.`)}>Mark paid</button>
      )}
      {status !== 'renewed' && (
        <button type="button" className="btn" disabled={busy} onClick={() => save({ status: 'renewed' }, `Mark ${label} as renewed? Reminders stop.`)}>Mark renewed</button>
      )}
      {closed && (
        <button type="button" className="btn" disabled={busy} onClick={() => save({ status: 'upcoming' }, `Reopen ${label}? Reminders start again.`)}>Reopen</button>
      )}
    </div>
  );
}
