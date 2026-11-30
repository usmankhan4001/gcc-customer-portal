'use client';

import { useState } from 'react';
import { StatusNote } from './StatusNote';
import { useStaffAction } from './useStaffAction';

export function NoteForm({ clientId, companies }: { clientId: string; companies: Array<{ id: string; name: string }> }) {
  const { busy, note, run } = useStaffAction();
  const [body, setBody] = useState('');
  const [companyId, setCompanyId] = useState(companies.length === 1 ? companies[0].id : '');

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (await run(`/api/admin/clients/${clientId}/notes`, 'POST', { body, companyId: companyId || null }, () => 'Note saved.')) setBody('');
  }

  return (
    <form className="card admin-form-stack" onSubmit={add} style={{ marginBottom: 'var(--space-4)' }}>
      <label className="field">
        <span>New note (staff only, the client never sees it; it cannot be edited)</span>
        <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} maxLength={3000} required />
      </label>
      <label className="field">
        <span>About</span>
        <select value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
          <option value="">The client</option>
          {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <StatusNote note={note} />
      <button type="submit" className="btn btn-primary" disabled={busy || !body.trim()}>{busy ? 'Saving...' : 'Add note'}</button>
    </form>
  );
}
