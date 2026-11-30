'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

/** Under a document: the expiry date the client typed in, and "renew this with us". */
export default function DocumentExpiry({ documentId, name, expiry }: { documentId: string; name: string; expiry: string }) {
  const router = useRouter();
  const [value, setValue] = useState(expiry);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const button = { minHeight: 'var(--touch-target)' };
  const summary = `${expiry ? `Expiry date ${expiry}` : 'Add expiry date'} · renewal`;

  async function send(path: string, init: RequestInit, done: (data: { alreadyRequested?: boolean }) => string) {
    setBusy(true);
    setMessage('');
    try {
      const res = await fetch(path, init);
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? 'Something went wrong. Please try again.');
      setMessage(done(data));
      router.refresh();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <details>
      {/* The spoken name starts with the visible text, so voice control can still say what it sees. */}
      <summary aria-label={`${summary} for ${name}`} style={{ ...button, display: 'flex', alignItems: 'center', cursor: 'pointer', fontSize: 13 }}>
        {summary}
      </summary>
      <form
        style={{ display: 'grid', gap: 'var(--space-2)' }}
        onSubmit={(e) => {
          e.preventDefault();
          void send(
            `/api/vault/${documentId}`,
            { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expiry_date: value || null }) },
            () => 'Saved.',
          );
        }}
      >
        <label className="field" style={{ display: 'block', margin: 0 }}>
          <span>Expiry date shown on the document</span>
          <input type="date" value={value} min="2000-01-01" max="2099-12-31" onChange={(e) => setValue(e.target.value)} />
        </label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
          <button type="submit" className="btn btn-ghost" style={button} disabled={busy}>
            Save date
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            style={button}
            disabled={busy}
            onClick={() =>
              send(`/api/vault/${documentId}/renewal`, { method: 'POST' }, (data) =>
                data.alreadyRequested ? 'You have already asked us to renew this.' : 'Request sent. Our team will contact you with a price.',
              )
            }
          >
            Ask us to renew
          </button>
        </div>
      </form>
      <p role="status" style={{ margin: 0, fontSize: 13 }}>
        {message}
      </p>
    </details>
  );
}
