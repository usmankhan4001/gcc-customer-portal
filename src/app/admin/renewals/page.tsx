import Link from 'next/link';
import { redirect } from 'next/navigation';
import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { PageHeader } from '@/components/admin/PageHeader';
import { RenewalRemindButton } from '@/components/admin/RenewalRemindButton';
import { db } from '@/lib/db';
import { companies, notifications, renewals, users } from '@/lib/db/schema';
import { canRemind, deliveryLabel, dueBadge, parseWindow, RENEWAL_STATUS_LABEL, RENEWAL_WINDOWS, renewalName } from '@/lib/admin-ui/renewals';
import { daysUntilDue } from '@/lib/notify/due';
import { formatMoney } from '@/lib/catalog/quote';
import { requireStaff } from '@/lib/staff/session';
import { can, canOnClient } from '@/lib/staff/roles';
import { companyScope } from '@/lib/staff/queries';
import { formatDate, formatDateTime } from '@/lib/staff/ui';

export const dynamic = 'force-dynamic';

export default async function RenewalsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const staff = await requireStaff();
  if (!staff) redirect('/auth?redirect=/admin/renewals');
  if (!can(staff.dbRole, 'clients.view')) redirect('/admin/dashboard');

  const within = parseWindow((await searchParams).days);
  const client = alias(users, 'client_user');
  // shortcut: no paging; every open renewal is loaded, then filtered, so the headline counts match the list.
  const open = await db
    .select({ renewal: renewals, company: companies, clientName: client.full_name })
    .from(renewals)
    .innerJoin(companies, eq(renewals.company_id, companies.id))
    .leftJoin(client, eq(companies.user_id, client.id))
    .where(and(companyScope(staff), ne(renewals.status, 'renewed')))
    .orderBy(asc(renewals.due_date));

  const now = new Date();
  const all = open.map((r) => ({ ...r, days: daysUntilDue(r.renewal.due_date, now) }));
  const unpaid = all.filter((r) => r.renewal.status !== 'paid');
  // A window includes what is already overdue: it still needs doing.
  const rows = within ? unpaid.filter((r) => r.days <= within) : all;

  const clientIds = [...new Set(rows.map((r) => r.company.user_id))];
  const log = clientIds.length
    ? await db
        .select()
        .from(notifications)
        .where(and(inArray(notifications.user_id, clientIds), eq(notifications.category, 'renewal')))
        .orderBy(desc(notifications.created_at))
    : [];

  return (
    <div className="wrap admin-page">
      <PageHeader eyebrow="Day to day" title="Renewals" subtitle="Company renewals by due date, with the reminders already sent." />

      <div className="admin-metrics-grid">
        <div className="card">
          <p className="admin-form-note">Overdue</p>
          <h3>{unpaid.filter((r) => r.days < 0).length}</h3>
        </div>
        {RENEWAL_WINDOWS.map((w) => (
          <div className="card" key={w}>
            <p className="admin-form-note">Due in {w} days</p>
            <h3>{unpaid.filter((r) => r.days >= 0 && r.days <= w).length}</h3>
          </div>
        ))}
      </div>

      <nav className="admin-actions" aria-label="Filter by due date" style={{ margin: 'var(--space-4) 0' }}>
        {[null, ...RENEWAL_WINDOWS].map((w) => (
          <Link
            key={w ?? 'all'}
            href={w ? `/admin/renewals?days=${w}` : '/admin/renewals'}
            className={`btn ${within === w ? 'btn-primary' : ''}`}
            aria-current={within === w ? 'page' : undefined}
          >
            {w ? `${w} days and overdue` : 'All'}
          </Link>
        ))}
      </nav>

      <div className="admin-table-card">
        {rows.length === 0 ? (
          <div className="cl-empty"><p>{within ? `No renewals are due in the next ${within} days.` : 'No renewals yet. Add them on a client record, under Renewals.'}</p></div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Renewal date</th>
                  <th className="hide-phone">Invoice</th>
                  <th className="hide-phone">Reminders sent</th>
                  <th className="is-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ renewal, company, clientName, days }) => {
                  const sent = log.filter((n) => n.dedupe_key?.startsWith(`renewal:${renewal.id}:`));
                  const badge = dueBadge(days);
                  return (
                    <tr key={renewal.id}>
                      <td>
                        <Link href={`/admin/companies/${company.id}`}><strong>{company.company_name}</strong></Link>
                        <div>{clientName ?? 'Client'} · {renewalName(renewal.renewal_type)} {renewal.renewal_year}</div>
                      </td>
                      <td>
                        {formatDate(renewal.due_date)}
                        {renewal.status !== 'paid' && <div><span className={badge.cls}>{badge.label}</span></div>}
                      </td>
                      <td className="hide-phone">
                        {RENEWAL_STATUS_LABEL[renewal.status]}
                        <div>{renewal.fee_cents ? formatMoney(renewal.fee_cents, 'usd') : 'Fee not set'}</div>
                      </td>
                      <td className="hide-phone">
                        {sent.length === 0 ? (
                          'None'
                        ) : (
                          <details>
                            <summary>{sent.length}, last {formatDate(sent[0].created_at)}</summary>
                            <ul>
                              {sent.map((n) => (
                                <li key={n.id}>
                                  {formatDateTime(n.created_at)}: {n.title}. {deliveryLabel(n.email_status, n.whatsapp_status)}
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </td>
                      <td className="is-right">
                        {canRemind(renewal.status, company.status, company.stage) &&
                          canOnClient(staff.dbRole, 'clients.view', staff.userId, company.assigned_to) && (
                            <RenewalRemindButton renewalId={renewal.id} company={company.company_name} />
                          )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
