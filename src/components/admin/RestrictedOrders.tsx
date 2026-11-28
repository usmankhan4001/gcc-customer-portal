import { desc, eq, inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { auditEvents, users } from '@/lib/db/schema';
import { pendingScreenings, RESTRICTED, SCREENED } from '@/lib/orders/screening';
import { formatDateTime } from '@/lib/staff/ui';
import { ScreenedButton } from './ScreenedButton';

/** Dashboard section: orders stopped by the restricted-industry declaration. Hidden when there are none. */
export async function RestrictedOrders() {
  // shortcut: reads every screening event ever; add a status column if these reach the thousands.
  const rows = await db
    .select({
      action: auditEvents.action,
      entityId: auditEvents.entity_id,
      at: auditEvents.created_at,
      name: auditEvents.actor_name,
      details: auditEvents.details,
      whatsapp: users.whatsapp_number,
      email: users.email,
    })
    .from(auditEvents)
    .leftJoin(users, eq(auditEvents.actor_id, users.id))
    .where(inArray(auditEvents.action, [RESTRICTED, SCREENED]))
    .orderBy(desc(auditEvents.created_at));
  const pending = pendingScreenings(rows);
  if (!pending.length) return null;

  return (
    <section className="admin-dash-section" aria-label="Orders needing a manual review">
      <h2 className="admin-section-head">Orders needing a manual review ({pending.length})</h2>
      <p className="admin-form-note">The client declared a restricted industry. Nothing was charged, and they were told our team will contact them.</p>
      <div className="admin-table-card">
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>Client</th><th>Business</th><th className="hide-phone">When</th><th className="is-right">Action</th></tr></thead>
            <tbody>
              {pending.map((r) => {
                const d = (r.details ?? {}) as { jurisdiction?: string; activity?: string; email?: string };
                const name = r.name ?? 'Client';
                return (
                  <tr key={r.entityId}>
                    <td><strong>{name}</strong><div>{[r.email ?? d.email, r.whatsapp].filter(Boolean).join(' · ')}</div></td>
                    <td>{d.activity ?? '–'}<div>{d.jurisdiction}</div></td>
                    <td className="hide-phone">{formatDateTime(r.at)}</td>
                    <td className="is-right"><ScreenedButton quoteId={r.entityId} name={name} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
