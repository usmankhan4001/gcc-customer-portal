'use client';

import { useState } from 'react';
import { StatusNote } from './StatusNote';
import { deliveryText, useStaffAction } from './useStaffAction';

/** A service message to one client. Marketing and offers are not sent from here. */
export function MessageForm({ companyId }: { companyId: string }) {
  const { busy, note, run } = useStaffAction();
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState(true);
  const [whatsapp, setWhatsapp] = useState(true);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const by = [email && 'email', whatsapp && 'WhatsApp', 'the portal'].filter(Boolean).join(', ');
    if (!window.confirm(`Send "${title}" to the client by ${by}? It cannot be unsent.`)) return;
    const ok = await run(`/api/admin/companies/${companyId}/messages`, 'POST', { title, message, email, whatsapp }, (d) =>
      deliveryText(d?.delivery, { email, whatsapp }),
    );
    if (ok) {
      setTitle('');
      setMessage('');
    }
  }

  return (
    <form className="card admin-form-stack" onSubmit={send} style={{ marginBottom: 'var(--space-4)' }}>
      <strong>Send a message</strong>
      <p className="admin-form-note">For updates about this application only, not marketing. A sent message cannot be unsent.</p>
      <label className="field">
        <span>Subject</span>
        <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} minLength={3} maxLength={80} required />
      </label>
      <label className="field">
        <span>Message (sent as one paragraph)</span>
        <textarea value={message} onChange={(e) => setMessage(e.target.value)} minLength={5} maxLength={600} rows={4} required />
      </label>
      <label><input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} /> Email</label>
      <label><input type="checkbox" checked={whatsapp} onChange={(e) => setWhatsapp(e.target.checked)} /> WhatsApp</label>
      <StatusNote note={note} />
      <button type="submit" className="btn btn-primary" disabled={busy || (!email && !whatsapp)}>{busy ? 'Sending...' : 'Send message'}</button>
    </form>
  );
}
