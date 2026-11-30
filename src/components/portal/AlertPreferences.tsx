'use client';

import { useState } from 'react';

const CHANNELS = [
  { key: 'email', label: 'Email alerts' },
  { key: 'whatsapp', label: 'WhatsApp alerts' },
] as const;

export default function AlertPreferences({ email, whatsapp }: { email: boolean; whatsapp: boolean }) {
  const [on, setOn] = useState({ email, whatsapp });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const change = async (key: 'email' | 'whatsapp', value: boolean) => {
    setBusy(true);
    setMessage('');
    const res = await fetch('/api/v1/me/alerts', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [key]: value }),
    }).catch(() => null);
    if (res?.ok) setOn((current) => ({ ...current, [key]: value }));
    setMessage(res?.ok ? 'Saved.' : 'Could not save. Please try again.');
    setBusy(false);
  };

  return (
    <fieldset className="card" style={{ margin: 0, display: 'grid', gap: 'var(--space-2)' }}>
      <legend className="sr-only">Alerts</legend>
      {CHANNELS.map(({ key, label }) => (
        <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', minHeight: 44, cursor: 'pointer' }}>
          <input type="checkbox" style={{ width: 20, height: 20 }} checked={on[key]} disabled={busy} onChange={(e) => change(key, e.target.checked)} />
          <strong>{label}</strong>
        </label>
      ))}
      <p className="admin-form-note" style={{ margin: 0 }}>Payment notices are always sent.</p>
      <p role="status" className="admin-form-note" style={{ margin: 0 }}>{message}</p>
    </fieldset>
  );
}
