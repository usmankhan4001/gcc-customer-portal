'use client';

import { useEffect, useState } from 'react';

interface Device {
  id: string;
  name: string;
  platform: string;
  lastUsedAt: string;
}

/** Phones signed in to the app, each with a button to sign it out. Renders nothing when there are none. */
export default function AppDevices() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    fetch('/api/v1/auth/devices')
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => setDevices(d.devices))
      .catch(() => setError('Could not load your signed-in devices.'));
  }, []);

  const signOut = async (id: string) => {
    setBusy(id);
    setError('');
    const res = await fetch(`/api/v1/auth/devices/${id}`, { method: 'DELETE' }).catch(() => null);
    if (res?.ok || res?.status === 404) setDevices((list) => list.filter((d) => d.id !== id));
    else setError('Could not sign that device out. Please try again.');
    setBusy('');
  };

  if (!devices.length && !error) return null;

  return (
    <section className="card" aria-labelledby="app-devices" style={{ display: 'grid', gap: 'var(--space-3)' }}>
      <h2 id="app-devices" style={{ margin: 0, fontSize: 16 }}>Devices signed in to the app</h2>
      {error && <p role="alert" className="admin-form-note" style={{ margin: 0 }}>{error}</p>}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 'var(--space-3)' }}>
        {devices.map((d) => (
          <li key={d.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-3)' }}>
            <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              <strong style={{ display: 'block' }}>{d.name}</strong>
              <span className="admin-form-note" style={{ margin: 0 }}>
                {d.platform}, last used {new Date(d.lastUsedAt).toLocaleDateString('en-GB', { dateStyle: 'medium' })}
              </span>
            </span>
            <button type="button" className="btn btn-outline" style={{ minHeight: 44 }} disabled={busy === d.id} onClick={() => signOut(d.id)} aria-label={`Sign out ${d.name}`}>
              Sign out
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
