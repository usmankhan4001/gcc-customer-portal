'use client';

import { useState } from 'react';

/** The visitor's side of a share link: password when there is one, then short-lived download links. */
export default function SharedFiles({ token, needsPassword }: { token: string; needsPassword: boolean }) {
  const [password, setPassword] = useState('');
  const [files, setFiles] = useState<{ name: string; url: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function open(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/vault/share/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? 'Something went wrong. Please try again.');
      setFiles(data.files);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (files) {
    return (
      <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
        {files.map((f) => (
          <a key={f.url} href={f.url} className="btn btn-primary" style={{ minHeight: 'var(--touch-target)', overflowWrap: 'anywhere' }}>
            Download {f.name}
          </a>
        ))}
        <p style={{ margin: 0, fontSize: 14, color: 'var(--text-secondary)' }}>These download links work for 5 minutes. Reload the page for new ones.</p>
      </div>
    );
  }

  return (
    <form onSubmit={open}>
      {needsPassword && (
        <label className="field" style={{ display: 'block', textAlign: 'left' }}>
          <span>Password</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" required />
        </label>
      )}
      {error && (
        <p role="alert" style={{ color: 'var(--danger)', fontSize: 14 }}>
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-primary" disabled={busy} style={{ width: '100%', minHeight: 'var(--touch-target)' }}>
        {busy ? 'Opening…' : 'Show download links'}
      </button>
    </form>
  );
}
