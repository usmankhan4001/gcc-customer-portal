'use client';

import { useState } from 'react';
import { StatusNote } from './StatusNote';
import { useStaffAction } from './useStaffAction';

/** The result of the official identity check. The client's vault shows "KYC verified" once it is recorded. */
export function KycControl({ companyId, completed, reference }: { companyId: string; completed: boolean; reference: string | null }) {
  const { busy, note, run } = useStaffAction();
  const [text, setText] = useState('');

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!window.confirm(completed ? 'Reopen the identity check?' : 'Record the identity check as complete? The client is told.')) return;
    const body = completed ? { completed: false, reason: text } : { completed: true, reference: text };
    if (await run(`/api/admin/companies/${companyId}/kyc`, 'POST', body, () => 'Saved.')) setText('');
  }

  return (
    <form className="card admin-form-stack" onSubmit={save} style={{ marginBottom: 'var(--space-4)' }}>
      <strong>Official identity check: {completed ? 'complete' : 'not recorded'}</strong>
      {completed && reference && <p className="admin-form-note">Reference: {reference}</p>}
      <label className="field">
        <span>{completed ? 'Reason for reopening' : 'Reference (optional)'}</span>
        <input type="text" value={text} onChange={(e) => setText(e.target.value)} required={completed} minLength={completed ? 5 : undefined} maxLength={completed ? 500 : 100} />
      </label>
      <StatusNote note={note} />
      <button type="submit" className="btn" disabled={busy}>{completed ? 'Reopen check' : 'Mark check complete'}</button>
    </form>
  );
}
