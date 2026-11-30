'use client';

import { useState, type FormEvent } from 'react';
import type { DeletionMethod } from '@/lib/account/confirm';

const input = { width: '100%', minHeight: 44, padding: '0 12px', font: 'inherit', border: '1px solid var(--border-hover)', borderRadius: 8 };

export default function DeleteAccountForm({ method }: { method: DeletionMethod }) {
  const [confirm, setConfirm] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const post = async (url: string, body?: unknown) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => null);
    if (res?.ok) return true;
    const data = await res?.json().catch(() => null);
    setError(data?.error ?? 'Something went wrong. Please try again.');
    return false;
  };

  const sendCode = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    if (await post('/api/v1/account/delete/code')) setNotice('We sent a code to your WhatsApp number.');
    setBusy(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    const proof = method === 'password' ? { password: secret } : method === 'code' ? { otp: secret } : {};
    // A full page load, so nothing of the deleted account stays in the browser's memory.
    if (await post('/api/v1/account/delete', { confirm: confirm.trim(), ...proof })) window.location.assign('/auth');
    else setBusy(false);
  };

  return (
    <form onSubmit={submit} className="card" style={{ display: 'grid', gap: 'var(--space-3)' }}>
      {method === 'password' && (
        <label>
          Your password
          <input type="password" autoComplete="current-password" required value={secret} onChange={(e) => setSecret(e.target.value)} style={input} />
        </label>
      )}
      {method === 'code' && (
        <>
          <button type="button" className="btn btn-outline" style={{ minHeight: 44 }} onClick={sendCode} disabled={busy}>
            Send me a WhatsApp code
          </button>
          <label>
            Code from WhatsApp
            <input inputMode="numeric" autoComplete="one-time-code" required value={secret} onChange={(e) => setSecret(e.target.value)} style={input} />
          </label>
        </>
      )}
      <label>
        Type DELETE to confirm
        <input autoComplete="off" autoCapitalize="characters" required value={confirm} onChange={(e) => setConfirm(e.target.value)} style={input} />
      </label>
      <p role="status" className="admin-form-note" style={{ margin: 0 }}>{notice}</p>
      {error && <p role="alert" style={{ margin: 0, color: 'var(--danger)' }}>{error}</p>}
      <button
        type="submit"
        className="btn btn-outline"
        style={{ minHeight: 44, color: 'var(--danger)', borderColor: 'var(--danger-border)' }}
        disabled={busy || confirm.trim() !== 'DELETE'}
      >
        {busy ? 'Please wait...' : 'Delete my account permanently'}
      </button>
    </form>
  );
}
