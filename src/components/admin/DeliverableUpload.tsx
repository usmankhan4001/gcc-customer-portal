'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { DELIVERABLE_CATEGORIES } from '@/lib/staff/documents';

/** Put a finished document in the client's vault: ask for a one-time upload link, send the file, save it. */
export function DeliverableUpload({ companyId }: { companyId: string }) {
  const router = useRouter();
  const [category, setCategory] = useState<string>(DELIVERABLE_CATEGORIES[0].value);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    if (!file) return;
    setBusy(true);
    setError('');
    const call = async (body: Record<string, unknown>) => {
      const res = await fetch(`/api/admin/companies/${companyId}/deliverables`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, fileName: file.name, ...body }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? 'Something went wrong. Please try again.');
      return data;
    };
    try {
      const { uploadUrl, key } = await call({ action: 'start', mimeType: file.type });
      const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
      if (!put.ok) throw new Error('Upload to storage failed.');
      await call({ action: 'finish', key });
      form.reset();
      setFile(null);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card admin-form-stack" style={{ marginBottom: 'var(--space-4)' }} onSubmit={submit}>
      <div className="admin-card-stack-title">Upload a finished document to the client vault</div>
      {error && <p className="admin-text-error" role="alert">{error}</p>}
      <label className="field">
        <span>Document type</span>
        <select value={category} onChange={(e) => setCategory(e.target.value)} disabled={busy}>
          {DELIVERABLE_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      </label>
      <label className="field">
        <span>File (PDF, JPG, PNG, WebP or HEIC, up to 25 MB)</span>
        <input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.heic" onChange={(e) => setFile(e.target.files?.[0] ?? null)} disabled={busy} required />
      </label>
      <button type="submit" className="btn btn-primary" disabled={busy || !file}>{busy ? 'Uploading...' : 'Upload'}</button>
    </form>
  );
}
