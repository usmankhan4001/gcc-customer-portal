'use client';

import { useState } from 'react';
import { StatusNote } from './StatusNote';
import { deliveryText, useStaffAction } from './useStaffAction';

const CUSTOM = '__custom';

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** Ask the client for one document: an item still missing from their list, or something else. */
export function DocumentRequestForm({ companyId, options }: { companyId: string; options: { key: string; label: string }[] }) {
  const { busy, note, run } = useStaffAction();
  const [pick, setPick] = useState(options[0]?.key ?? CUSTOM);
  const [label, setLabel] = useState('');
  const [message, setMessage] = useState('');
  const [dueDate, setDueDate] = useState(() => inDays(7));
  // The list shrinks after a request is answered; never submit a key that is no longer offered.
  const selected = pick === CUSTOM || options.some((o) => o.key === pick) ? pick : (options[0]?.key ?? CUSTOM);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!window.confirm('Send this request to the client by email and WhatsApp? It cannot be unsent.')) return;
    const ok = await run(
      `/api/admin/companies/${companyId}/document-requests`,
      'POST',
      { ...(selected === CUSTOM ? { label } : { requirementKey: selected }), note: message, dueDate },
      (d) => `Request sent. ${deliveryText(d?.delivery)}`,
    );
    if (ok) {
      setLabel('');
      setMessage('');
    }
  }

  return (
    <form className="card admin-form-stack" onSubmit={send} style={{ marginBottom: 'var(--space-4)' }}>
      <strong>Request a document</strong>
      <label className="field">
        <span>Document</span>
        <select value={selected} onChange={(e) => setPick(e.target.value)}>
          {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          <option value={CUSTOM}>Something else...</option>
        </select>
      </label>
      {selected === CUSTOM && (
        <label className="field">
          <span>Document name</span>
          <input type="text" value={label} onChange={(e) => setLabel(e.target.value)} minLength={3} maxLength={80} required />
        </label>
      )}
      <label className="field">
        <span>Due date</span>
        <input type="date" value={dueDate} min={inDays(0)} onChange={(e) => setDueDate(e.target.value)} required />
      </label>
      <label className="field">
        <span>Note to the client (optional)</span>
        <input type="text" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={300} />
      </label>
      <StatusNote note={note} />
      <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Sending...' : 'Send request'}</button>
    </form>
  );
}
