'use client';

import Link from 'next/link';
import { useState } from 'react';
import { IMPORT_DOCUMENTS, parseCompanyImport } from '@/lib/companies/import';
import { JURISDICTIONS } from '@/lib/jurisdictions';

const EMPTY = {
  companyName: '',
  jurisdiction: '',
  registrationNumber: '',
  incorporationDate: '',
  licenceExpiry: '',
  businessActivity: '',
  notes: '',
  documents: [] as string[],
};

export default function ImportCompanyForm({ hasCompanies }: { hasCompanies: boolean }) {
  const [data, setData] = useState(EMPTY);
  const [step, setStep] = useState<1 | 2>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState<'new' | 'already' | null>(null);
  const set = (patch: Partial<typeof EMPTY>) => setData((d) => ({ ...d, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    // Step 1 is checked with the same rules as the server, with a stand-in for the answer asked on step 2.
    const check = parseCompanyImport(step === 1 ? { ...data, businessActivity: 'asked on step 2', notes: '' } : data);
    if (!check.ok) return setError(check.message);
    if (step === 1) return setStep(2);

    setBusy(true);
    try {
      const res = await fetch('/api/companies/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) return setSent(body?.alreadySent ? 'already' : 'new');
      setError(body?.error ?? 'We could not save your company. Please try again.');
    } catch {
      setError('We could not reach the server. Your answers are still here, so please try again.');
    }
    setBusy(false);
  }

  if (sent) {
    return (
      <div className="card" role="status">
        <h2 style={{ marginTop: 0, fontSize: 18 }}>{sent === 'already' ? 'We already have this request' : 'Sent for review'}</h2>
        <p>
          {data.companyName} is with our team. It appears under &quot;My companies&quot; once it has been checked and added, and we will ask for the documents we need.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          <Link href="/dashboard" className="btn btn-primary">Back to dashboard</Link>
          {!hasCompanies && <Link href="/vault" className="btn btn-outline">Upload documents now</Link>}
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="card">
      <p style={{ margin: '0 0 16px', fontWeight: 700 }}>
        Step {step} of 2: {step === 1 ? 'Registration details' : 'Activity and documents'}
      </p>
      {error && <p role="alert" style={{ color: 'var(--danger)', fontWeight: 600 }}>{error}</p>}

      {step === 1 ? (
        <>
          <div className="field">
            <label htmlFor="imp-name">Company name, as registered</label>
            <input id="imp-name" value={data.companyName} onChange={(e) => set({ companyName: e.target.value })} maxLength={120} required />
          </div>
          <div className="field">
            <label htmlFor="imp-country">Where it is registered</label>
            <select id="imp-country" value={data.jurisdiction} onChange={(e) => set({ jurisdiction: e.target.value })} required>
              <option value="">Choose one</option>
              {JURISDICTIONS.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="imp-number">Registration or licence number</label>
            <input id="imp-number" value={data.registrationNumber} onChange={(e) => set({ registrationNumber: e.target.value })} maxLength={60} required />
          </div>
          <div className="field">
            <label htmlFor="imp-incorporated">Incorporation date (optional)</label>
            <input id="imp-incorporated" type="date" value={data.incorporationDate} onChange={(e) => set({ incorporationDate: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="imp-expiry">Licence expiry date (optional)</label>
            <input id="imp-expiry" type="date" value={data.licenceExpiry} onChange={(e) => set({ licenceExpiry: e.target.value })} />
          </div>
        </>
      ) : (
        <>
          <div className="field">
            <label htmlFor="imp-activity">What does the company do?</label>
            <textarea id="imp-activity" rows={3} value={data.businessActivity} onChange={(e) => set({ businessActivity: e.target.value })} maxLength={500} required />
          </div>
          <fieldset style={{ border: 0, padding: 0, margin: '0 0 16px' }}>
            <legend style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>Documents you have (tick any)</legend>
            {IMPORT_DOCUMENTS.map((d) => (
              <label key={d.value} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 44, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={data.documents.includes(d.value)}
                  onChange={(e) => set({ documents: e.target.checked ? [...data.documents, d.value] : data.documents.filter((v) => v !== d.value) })}
                  style={{ width: 20, height: 20, flex: 'none' }}
                />
                {d.label}
              </label>
            ))}
          </fieldset>
          <div className="field">
            <label htmlFor="imp-notes">Anything else we should know (optional)</label>
            <textarea id="imp-notes" rows={3} value={data.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={1000} />
          </div>
        </>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
        {step === 2 ? (
          <button type="button" className="btn btn-outline" disabled={busy} onClick={() => { setError(''); setStep(1); }}>Back</button>
        ) : (
          <Link href="/dashboard" className="btn btn-outline">Cancel</Link>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {step === 1 ? 'Continue' : busy ? 'Sending…' : 'Send for review'}
        </button>
      </div>
    </form>
  );
}
