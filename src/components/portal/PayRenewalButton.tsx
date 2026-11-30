'use client';

import { useState } from 'react';

export function PayRenewalButton({ renewalId, label }: { renewalId: string; label: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pay() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/renewals/${renewalId}/pay`, { method: 'POST' }).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (res?.ok && data?.url) return window.location.assign(data.url);
    setBusy(false);
    setError(data?.error ?? 'We could not start the payment. Please try again.');
  }

  return (
    <div>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={pay} aria-label={`Pay now: ${label}`}>
        {busy ? 'Opening payment...' : 'Pay now'}
      </button>
      {error && <p role="alert" style={{ color: 'var(--danger, #b91c1c)' }}>{error}</p>}
    </div>
  );
}
