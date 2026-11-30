import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DocumentActions } from '@/components/admin/DocumentActions';
import { NoteForm } from '@/components/admin/NoteForm';
import { PageHeader } from '@/components/admin/PageHeader';
import { TaskForm } from '@/components/admin/TaskForm';
import { TaskList } from '@/components/admin/TaskList';
import { deliveryLabel } from '@/lib/admin-ui/renewals';
import { loadClientRecord, milestonesFor } from '@/lib/staff/client-record';
import { REVIEW_LABEL } from '@/lib/staff/documents';
import { canOnClient } from '@/lib/staff/roles';
import { requireStaffPage } from '@/lib/staff/session';
import { STAGE_LABEL } from '@/lib/staff/stages';
import { taskOwners, taskSubjects } from '@/lib/staff/tasks';
import { describeEvent } from '@/lib/staff/timeline';
import { BANK_LABEL, formatDate, formatDateTime, stageBadgeClass, stageLabel, WAITING_LABEL } from '@/lib/staff/ui';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECTIONS = {
  companies: 'Companies',
  tasks: 'Tasks',
  notes: 'Internal notes',
  documents: 'Documents',
  orders: 'Orders',
  messages: 'Messages',
  timeline: 'Timeline',
} as const;
const MILESTONE_STATE = { done: 'Done', current: 'Current', pending: 'To do' } as const;

function Section({ id, children }: { id: keyof typeof SECTIONS; children: React.ReactNode }) {
  return (
    <section id={id} className="admin-dash-section" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} className="admin-section-head">{SECTIONS[id]}</h2>
      {children}
    </section>
  );
}

const Empty = ({ text }: { text: string }) => <div className="admin-table-card"><div className="cl-empty"><p>{text}</p></div></div>;

function Table({ head, empty, rows }: { head: string[]; empty: string; rows: React.ReactNode[] }) {
  if (!rows.length) return <Empty text={empty} />;
  return (
    <div className="admin-table-card">
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{rows}</tbody>
        </table>
      </div>
    </div>
  );
}

/** One client: every company, task, note, document, order, message and event this staff member may see. */
export default async function ClientRecordPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const staff = await requireStaffPage(`/admin/clients/${id}`);
  if (!UUID.test(id)) notFound();
  const record = await loadClientRecord(staff, id);
  if (!record) notFound();
  const { client, companies } = record;
  const [owners, subjects] = await Promise.all([taskOwners(), taskSubjects(record.tasks, staff.dbRole)]);
  const companyName = (companyId: string | null) => companies.find((c) => c.id === companyId)?.company_name;
  const options = companies.map((c) => ({ id: c.id, name: c.company_name }));
  const staffName = (userId: string | null) => (userId ? (owners.find((o) => o.id === userId)?.name ?? 'Former staff member') : 'Unassigned');

  return (
    <div className="wrap admin-page">
      <PageHeader
        eyebrow="Client record"
        title={client.name ?? client.email ?? 'Client'}
        subtitle={[client.email, client.phone, client.country, client.status === 'disabled' && 'Account disabled'].filter(Boolean).join(' · ')}
        backHref="/admin/companies"
        backLabel="Clients & Companies"
      />
      <nav className="admin-actions" aria-label="Record sections">
        {Object.entries(SECTIONS).map(([key, label]) => <a key={key} href={`#${key}`} className="btn">{label}</a>)}
      </nav>

      <Section id="companies">
        {companies.length === 0 && <Empty text="No paid applications." />}
        {companies.map((c) => (
          <div key={c.id} className="card admin-form-stack" style={{ marginBottom: 'var(--space-4)', overflowWrap: 'anywhere' }}>
            <div>
              <Link href={`/admin/companies/${c.id}`}><strong>{c.company_name}</strong></Link> · {c.jurisdiction}{' '}
              <span className={stageBadgeClass(c.stage)}>{stageLabel(c.stage)}</span>
              {c.on_hold && <> On hold, waiting on {WAITING_LABEL[c.waiting_on ?? ''] ?? c.waiting_on}</>}
            </div>
            <div>
              Bank: {c.bank_stage ? BANK_LABEL[c.bank_stage] : 'Not started'} · Identity check: {c.official_kyc_completed ? 'complete' : 'not recorded'} · Assigned: {staffName(c.assigned_to)}
            </div>
            <div>Estimated completion: {c.estimated_completion_at ? formatDate(c.estimated_completion_at) : 'not set'}</div>
            <details>
              <summary style={{ minHeight: 44, cursor: 'pointer' }}>Milestones</summary>
              <ol>
                {milestonesFor(c, record.events).map((m) => (
                  <li key={m.stage}>
                    {STAGE_LABEL[m.stage]}: {MILESTONE_STATE[m.state]}{m.at ? ` (${formatDate(m.at)})` : ''}
                  </li>
                ))}
              </ol>
            </details>
          </div>
        ))}
      </Section>

      <Section id="tasks">
        <TaskForm owners={owners} me={staff.userId} companies={options} clientId={id} />
        <TaskList tasks={record.tasks} subjects={subjects} owners={owners} empty="No tasks for this client." />
      </Section>

      <Section id="notes">
        <NoteForm clientId={id} companies={options} />
        {record.notes.length === 0 && <Empty text="No notes yet." />}
        {record.notes.map((n) => (
          <div key={n.id} className="card" style={{ marginBottom: 'var(--space-2)', overflowWrap: 'anywhere' }}>
            <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{n.body}</p>
            <p className="admin-form-note">
              {n.author_name ?? 'Staff'} · {formatDateTime(n.created_at)}{n.company_id ? ` · ${companyName(n.company_id)}` : ''}
            </p>
          </div>
        ))}
      </Section>

      <Section id="documents">
        <Table
          head={['Document', 'Status', 'Actions']}
          empty="No documents yet."
          rows={record.documents.map((d) => {
            const assignedTo = companies.find((c) => c.id === d.company_id)?.assigned_to;
            const may = (cap: 'documents.review' | 'kyc.view') => canOnClient(staff.dbRole, cap, staff.userId, assignedTo);
            return (
              <tr key={d.id}>
                <td><strong>{d.file_name}</strong><div>{d.category.replace(/_/g, ' ')} · {companyName(d.company_id) ?? 'No company'} · {formatDate(d.created_at)}</div></td>
                <td>{d.kind === 'deliverable' ? 'Delivered to client' : REVIEW_LABEL[d.review_status]}{d.status !== 'active' && ` (${d.status})`}{d.rejection_reason && <div>{d.rejection_reason}</div>}</td>
                <td>
                  <DocumentActions
                    documentId={d.id}
                    reviewStatus={d.review_status}
                    canReview={d.kind === 'client_upload' && d.status === 'active' && may('documents.review')}
                    canView={may(d.category === 'passport' || d.category === 'proof_of_address' ? 'kyc.view' : 'documents.review')}
                  />
                </td>
              </tr>
            );
          })}
        />
      </Section>

      <Section id="orders">
        <Table
          head={['Order', 'Amount', 'Payment']}
          empty="No orders."
          rows={record.orders.map((o) => (
            <tr key={o.id}>
              <td>{o.order_type.replace(/_/g, ' ')}<div>{companyName(o.company_id)} · {formatDate(o.created_at)}</div></td>
              <td>{(o.amount_total / 100).toLocaleString('en-US', { style: 'currency', currency: o.currency.toUpperCase() })}</td>
              <td>
                {o.payment_status}{o.paid_at && ` ${formatDate(o.paid_at)}`}
                {o.payment_status === 'paid' && <div><a href={`/api/orders/${o.id}/invoice`}>Invoice (PDF)</a></div>}
              </td>
            </tr>
          ))}
        />
      </Section>

      <Section id="messages">
        <Table
          head={['When', 'Message', 'Delivery']}
          empty="No messages yet."
          rows={record.messages.map((m) => (
            <tr key={m.id}>
              <td>{formatDateTime(m.created_at)}</td>
              <td><strong>{m.title}</strong><div>{m.message}</div></td>
              <td>In portal. {deliveryLabel(m.email_status, m.whatsapp_status)}</td>
            </tr>
          ))}
        />
      </Section>

      <Section id="timeline">
        <Table
          head={['When', 'Who', 'What']}
          empty="Nothing recorded yet."
          rows={record.events.map((e) => (
            <tr key={e.id}>
              <td>{formatDateTime(e.created_at)}</td>
              <td>{e.actor_name ?? 'System'}</td>
              <td>{describeEvent(e.action, e.details)}{companyName(e.company_id) && <div>{companyName(e.company_id)}</div>}</td>
            </tr>
          ))}
        />
      </Section>
    </div>
  );
}
