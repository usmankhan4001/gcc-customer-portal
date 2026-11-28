'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export type Note = { ok: boolean; text: string } | null;

const RESULT: Record<string, string> = { sent: 'sent', failed: 'failed' };

/** What happened on each channel, for the person who pressed Send. A skipped channel says so. */
export function deliveryText(d: { email_status?: string; whatsapp_status?: string } | undefined, channels = { email: true, whatsapp: true }) {
  const parts = [
    channels.email && `Email ${RESULT[d?.email_status ?? ''] ?? 'not sent (no address, or turned off by the client)'}`,
    channels.whatsapp && `WhatsApp ${RESULT[d?.whatsapp_status ?? ''] ?? 'not sent (no number, or turned off by the client)'}`,
  ].filter(Boolean);
  return `Saved to the client's portal. ${parts.join('. ')}.`;
}

/** One admin request with its busy state and result line; the page refreshes when it succeeds. */
export function useStaffAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);

  async function run(url: string, method: 'POST' | 'PATCH', body: unknown, success: (data: any) => string): Promise<boolean> {
    setBusy(true);
    setNote(null);
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      setNote({ ok: false, text: data?.error ?? 'Something went wrong. Please try again.' });
      return false;
    }
    setNote({ ok: true, text: success(data) });
    router.refresh();
    return true;
  }

  return { busy, note, run };
}
