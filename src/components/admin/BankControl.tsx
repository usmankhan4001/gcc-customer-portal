'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { BANK_STAGES, type BankStage } from '@/lib/staff/stages';
import { BANK_LABEL } from '@/lib/staff/ui';

interface Props {
  companyId: string;
  stage: string | null;
  rejectionReason: string | null;
  hireAUbo: boolean;
  /** What this person may do, worked out on the server from their role. */
  canMove: boolean;
  canConfirm: boolean;
}

export function BankControl(p: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [other, setOther] = useState('');
  const [reason, setReason] = useState('');

  async function run(body: Record<string, unknown>, done?: string) {
    setBusy(true);
    setError('');
    setNote('');
    const res = await fetch(`/api/admin/companies/${p.companyId}/bank`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return setError((await res?.json().catch(() => null))?.error ?? 'Something went wrong. Please try again.');
    setNote(done ?? '');
    setOther('');
    setReason('');
    router.refresh();
  }

  if (p.stage === 'rejected' || p.stage === 'access_handed_over') {
    return (
      <div className="admin-callout">
        <p>Bank application finished: {BANK_LABEL[p.stage]}{p.rejectionReason ? ` (${p.rejectionReason})` : ''}.</p>
      </div>
    );
  }
  if (!p.canMove && !p.canConfirm) return null;

  const index = p.stage ? BANK_STAGES.indexOf(p.stage as (typeof BANK_STAGES)[number]) : -1;
  const next: BankStage | undefined = BANK_STAGES[index + 1];
  const others: BankStage[] = [...BANK_STAGES.slice(0, Math.max(index, 0)), 'rejected'];

  return (
    <div className="admin-card-stack" style={{ alignItems: 'stretch', width: '100%' }}>
      <div className="admin-card-stack-title">Bank application</div>
      {error && <p className="admin-text-error" role="alert">{error}</p>}
      {note && <p role="status">{note}</p>}
      {p.canConfirm && p.stage === 'prepared' && (
        <>
          <button type="button" className="btn" disabled={busy} onClick={() => run({ action: 'confirm', check: 'ownership' }, 'Ownership check recorded.')}>
            Confirm ownership and control details match the verified identity
          </button>
          {p.hireAUbo && (
            <button type="button" className="btn" disabled={busy} onClick={() => run({ action: 'confirm', check: 'ubo_review' }, 'Operations review recorded.')}>
              Record the Operations review (Hire a UBO)
            </button>
          )}
        </>
      )}
      {p.canMove && next && (
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run({ action: 'move', to: next })}>
          Move bank stage to {BANK_LABEL[next]}
        </button>
      )}
      {p.canMove && (
        <form
          className="admin-form-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (other === 'rejected' && !window.confirm('Mark as rejected and send the client this reason? It cannot be undone or unsent.')) return;
            run({ action: 'move', to: other, reason });
          }}
        >
          <label className="field">
            <span>Go back or mark rejected</span>
            <select value={other} onChange={(e) => setOther(e.target.value)} required>
              <option value="">Choose...</option>
              {others.map((s) => <option key={s} value={s}>{BANK_LABEL[s]}</option>)}
            </select>
          </label>
          <label className="field">
            <span>{other === 'rejected' ? 'Reason (the client will see this)' : 'Reason'}</span>
            <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} required />
          </label>
          <button type="submit" className="btn" disabled={busy || !other || !reason.trim()}>Save</button>
        </form>
      )}
    </div>
  );
}
