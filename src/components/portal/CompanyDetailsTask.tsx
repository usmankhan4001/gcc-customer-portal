'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

const LABELS = ['First choice', 'Second choice', 'Third choice'];

/** First dashboard task after payment: three company name options and the nature of business. */
export default function CompanyDetailsTask({ companyId, activity }: { companyId: string; activity: string }) {
  const router = useRouter();
  const [names, setNames] = useState(['', '', '']);
  const [business, setBusiness] = useState(activity);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/companies/${companyId}/details`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyNames: names, businessActivity: business }),
    }).catch(() => null);
    if (res?.ok) return router.refresh();
    const data = await res?.json().catch(() => null);
    setBusy(false);
    setError(data?.error ?? 'We could not save this. Please try again.');
  }

  return (
    <form onSubmit={submit}>
      <p style={{ marginTop: 0 }}>
        Give us three company name options, in order of preference, and the nature of your business. The registry checks availability; we will tell you which name is approved.
      </p>
      {names.map((name, i) => (
        <div key={i} className="field">
          <label htmlFor={`company-name-${i}`}>{LABELS[i]}</label>
          <input id={`company-name-${i}`} value={name} maxLength={120} required onChange={(e) => setNames(names.map((v, j) => (j === i ? e.target.value : v)))} />
        </div>
      ))}
      <div className="field">
        <label htmlFor="company-activity">Nature of business</label>
        <textarea id="company-activity" value={business} rows={3} minLength={10} maxLength={500} required onChange={(e) => setBusiness(e.target.value)} />
      </div>
      {error && <p role="alert" style={{ color: 'var(--danger, #b91c1c)' }}>{error}</p>}
      <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Send company names'}</button>
    </form>
  );
}
