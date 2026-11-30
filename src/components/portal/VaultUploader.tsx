'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { UploadSimple, CircleNotch } from '@phosphor-icons/react';
import { UPLOAD_MIME_TYPES } from '@/lib/catalog/checklist';
import { uploadToVault } from '@/lib/vault/client-upload';

const CATEGORIES = [
  { value: 'trade_license', label: 'Trade License' },
  { value: 'moa_aoa', label: 'MOA / AOA' },
  { value: 'share_certificate', label: 'Share Certificate' },
  { value: 'tax_certificate', label: 'Tax Certificate' },
  { value: 'nominee_poa', label: 'Nominee POA' },
  { value: 'bank_document', label: 'Bank Document' },
  { value: 'other', label: 'Other' },
];

export default function VaultUploader() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [category, setCategory] = useState('other');
  const [expiry, setExpiry] = useState('');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setUploading(true);
    try {
      await uploadToVault(file, { category, expiry_date: expiry });
      setExpiry('');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong uploading your file.');
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
        <select
          aria-label="Document category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="cl-select"
          style={{ flex: '1 1 160px' }}
          disabled={uploading}
        >
          {CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>{c.label}</option>
          ))}
        </select>
        <label className="field" style={{ flex: '1 1 160px', margin: 0 }}>
          <span>Expiry date (optional)</span>
          <input type="date" value={expiry} min="2000-01-01" max="2099-12-31" onChange={(e) => setExpiry(e.target.value)} disabled={uploading} />
        </label>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={uploading}
          className="btn btn-primary"
          style={{ flex: '1 1 140px', minHeight: 'var(--touch-target)' }}
        >
          {uploading ? (
            <CircleNotch className="animate-spin" aria-hidden="true" />
          ) : (
            <UploadSimple aria-hidden="true" />
          )}
          {uploading ? 'Uploading…' : 'Upload document'}
        </button>
        <input ref={inputRef} type="file" hidden accept={UPLOAD_MIME_TYPES.join(',')} onChange={handleFileChange} />
      </div>
      <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>PDF, JPG, PNG, WebP or HEIC, up to 25 MB.</p>
      {error && (
        <p role="alert" style={{ margin: 0, fontSize: 14, color: 'var(--danger)' }}>
          {error}
        </p>
      )}
    </div>
  );
}
