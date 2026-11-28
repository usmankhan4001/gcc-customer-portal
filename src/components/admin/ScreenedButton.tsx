'use client';

import { StatusNote } from './StatusNote';
import { useStaffAction } from './useStaffAction';

export function ScreenedButton({ quoteId, name }: { quoteId: string; name: string }) {
  const { busy, note, run } = useStaffAction();
  return (
    <div className="admin-actions">
      <StatusNote note={note} />
      <button
        type="button"
        className="btn"
        disabled={busy}
        aria-label={`Mark the order from ${name} as handled`}
        onClick={() => {
          if (window.confirm(`Mark the order from ${name} as handled? It leaves this list.`)) {
            void run(`/api/admin/orders/${quoteId}/screened`, 'POST', {}, () => 'Saved.');
          }
        }}
      >
        Mark handled
      </button>
    </div>
  );
}
