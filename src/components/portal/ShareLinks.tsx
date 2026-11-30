'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export interface ActiveLink {
  id: string;
  title: string;
  detail: string;
}

/** The client's working share links, each with a button to withdraw it. */
export default function ShareLinks({ links }: { links: ActiveLink[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  if (!links.length) return null;

  async function revoke(id: string) {
    setBusy(id);
    setError('');
    const res = await fetch(`/api/vault/share/${id}`, { method: 'DELETE' }).catch(() => null);
    if (res?.ok) router.refresh();
    else setError('The link could not be withdrawn. Please try again.');
    setBusy('');
  }

  return (
    <section className="card" aria-labelledby="links-heading">
      <h2 id="links-heading" style={{ margin: 0, fontSize: 18 }}>
        Active share links
      </h2>
      {error && (
        <p role="alert" style={{ fontSize: 14, color: 'var(--danger)' }}>
          {error}
        </p>
      )}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {links.map((link) => (
          <li key={link.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-2)', padding: 'var(--space-2) 0' }}>
            <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              {link.title}
              <span style={{ display: 'block', fontSize: 13, color: 'var(--text-secondary)' }}>{link.detail}</span>
            </span>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ minHeight: 'var(--touch-target)' }}
              disabled={busy !== ''}
              onClick={() => revoke(link.id)}
              aria-label={`Withdraw link to ${link.title}`}
            >
              {busy === link.id ? 'Withdrawing…' : 'Withdraw'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
