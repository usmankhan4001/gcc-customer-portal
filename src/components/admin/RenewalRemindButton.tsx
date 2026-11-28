'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bell } from 'lucide-react';

export function RenewalRemindButton({ renewalId, company }: { renewalId: string; company: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  async function send() {
    if (!window.confirm(`Send a renewal reminder to the client of ${company} by email, WhatsApp and the portal? It cannot be unsent.`)) return;
    setBusy(true);
    setNote(null);
    const res = await fetch(`/api/admin/renewals/${renewalId}/remind`, { method: 'POST' }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      const data = await res?.json().catch(() => null);
      return setNote({ ok: false, text: data?.error ?? 'Could not send the reminder. Try again.' });
    }
    setNote({ ok: true, text: 'Recorded. Delivery results are in the log.' });
    router.refresh();
  }

  return (
    <div className="admin-actions">
      {note && (
        <span className={note.ok ? 'admin-form-note' : 'admin-text-error'} role={note.ok ? 'status' : 'alert'}>
          {note.text}
        </span>
      )}
      <button type="button" className="btn" disabled={busy} onClick={send} aria-label={`Send reminder for ${company}`}>
        <Bell size={16} aria-hidden="true" /> {busy ? 'Sending...' : 'Send reminder'}
      </button>
    </div>
  );
}
