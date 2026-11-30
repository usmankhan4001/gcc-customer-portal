'use client';

import { useState } from 'react';
import { StatusNote } from './StatusNote';
import { useStaffAction } from './useStaffAction';

/** The estimated completion date. Saving a different date tells the client once. */
export function EstimateControl({ companyId, date }: { companyId: string; date: string }) {
  const { busy, note, run } = useStaffAction();
  const [value, setValue] = useState(date);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!window.confirm(value ? 'Save this date? The client is told about the change.' : 'Remove the date? The client is told about the change.')) return;
    await run(`/api/admin/companies/${companyId}/estimate`, 'POST', { date: value || null }, (d) =>
      d?.changed ? 'Saved. The client has a new update in their portal.' : 'No change.',
    );
  }

  return (
    <form className="admin-form-stack" onSubmit={save}>
      <input type="date" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Estimated completion date (the client sees it)" style={{ minHeight: 44 }} />
      <StatusNote note={note} />
      <button type="submit" className="btn" disabled={busy || value === date}>{busy ? 'Saving...' : 'Save estimate'}</button>
    </form>
  );
}
