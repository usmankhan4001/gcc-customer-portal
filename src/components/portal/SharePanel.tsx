'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

/** One link for the selected documents (a bank-ready pack when more than one), with an optional password. */
export default function SharePanel({ documentIds, maxPack, onClear }: { documentIds: string[]; maxPack: number; onClear: () => void }) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [url, setUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const count = documentIds.length;
  const tooMany = count > 1 && count > maxPack;
  const button = { minHeight: 'var(--touch-target)' };

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setUrl('');
    setCopied(false);
    try {
      const res = await fetch('/api/vault/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ document_ids: documentIds, password: password || undefined }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? 'The link could not be created.');
      setUrl(data.url);
      setPassword('');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The link could not be created.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={create} style={{ display: 'grid', gap: 'var(--space-2)', padding: 'var(--space-4) var(--space-4) 0' }}>
      <strong aria-live="polite">{count} selected</strong>
      {tooMany && (
        <p style={{ margin: 0, fontSize: 14 }}>
          {maxPack < 2
            ? 'Pack links are available once you have a company with us. Select one document.'
            : `A pack can hold up to ${maxPack} documents.`}
        </p>
      )}
      <label className="field" style={{ display: 'block', margin: 0 }}>
        <span>Password for the link (optional, at least 8 characters)</span>
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} maxLength={100} autoComplete="new-password" />
      </label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
        <button type="submit" className="btn btn-primary" disabled={busy || tooMany} style={button}>
          {busy ? 'Creating…' : count > 1 ? 'Create bank-ready pack link' : 'Create share link'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onClear} style={button}>
          Clear selection
        </button>
      </div>
      {error && (
        <p role="alert" style={{ margin: 0, fontSize: 14, color: 'var(--danger)' }}>
          {error}
        </p>
      )}
      {url && (
        <div role="status" style={{ display: 'grid', gap: 'var(--space-2)' }}>
          <label className="field" style={{ display: 'block', margin: 0 }}>
            <span>Your link. Copy it now: it is not shown again. It expires in 7 days.</span>
            <input readOnly value={url} onFocus={(e) => e.target.select()} />
          </label>
          <button
            type="button"
            className="btn btn-ghost"
            style={button}
            onClick={() => navigator.clipboard.writeText(url).then(() => setCopied(true), () => setError('Select the link above and copy it.'))}
          >
            {copied ? 'Copied' : 'Copy link'}
          </button>
        </div>
      )}
    </form>
  );
}
