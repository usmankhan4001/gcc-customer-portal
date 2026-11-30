import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PageHeader } from '@/components/admin/PageHeader';
import { deliveryLabel } from '@/lib/admin-ui/renewals';
import { FAILED_MESSAGE_DAYS, failedMessages } from '@/lib/staff/queries';
import { can } from '@/lib/staff/roles';
import { requireStaffPage } from '@/lib/staff/session';
import { formatDateTime } from '@/lib/staff/ui';

export const dynamic = 'force-dynamic';

export default async function FailedMessagesPage() {
  const staff = await requireStaffPage('/admin/messages/failed');
  if (!can(staff.dbRole, 'clients.view')) redirect('/admin/dashboard');
  const rows = await failedMessages(staff);

  return (
    <div className="wrap admin-page">
      <PageHeader
        eyebrow="Day to day"
        title="Messages failed"
        subtitle={`Client messages with a failed delivery in the last ${FAILED_MESSAGE_DAYS} days. They are not resent automatically; each one is still in the client's portal.`}
        backHref="/admin/dashboard"
        backLabel="Dashboard"
      />
      {rows.length === 0 ? (
        <div className="admin-table-card"><div className="cl-empty"><p>No failed messages.</p></div></div>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 'var(--space-3)' }}>
          {rows.map(({ message: m, clientName, clientEmail, company }) => (
            <li key={m.id} className="card admin-form-stack" style={{ overflowWrap: 'anywhere' }}>
              <strong>{m.title}</strong>
              <div>{m.message}</div>
              <div>
                {formatDateTime(m.created_at)} · {deliveryLabel(m.email_status, m.whatsapp_status)}
                {m.push_status === 'failed' && ', Push failed'}
              </div>
              <div className="admin-actions">
                <Link className="btn" href={`/admin/clients/${m.user_id}#messages`}>{clientName ?? clientEmail ?? 'Client'}</Link>
                {company && <Link className="btn" href={`/admin/companies/${company.id}?tab=messages`}>Write again about {company.name}</Link>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
