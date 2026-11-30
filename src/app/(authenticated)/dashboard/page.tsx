import React from 'react';
import Link from 'next/link';
import { asc, desc, eq, and, or, isNull, gte, lte } from 'drizzle-orm';
import { PageHeader } from '@/components/admin/PageHeader';
import s from '@/components/portal/dash.module.css';
import PipelineStepTracker from '@/components/portal/PipelineStepTracker';
import ProgressEstimate from '@/components/portal/ProgressEstimate';
import PromoBanner from '@/components/portal/PromoBanner';
import EmptyState from '@/components/portal/EmptyState';
import CompanySwitcher from '@/components/portal/CompanySwitcher';
import { getServerSession } from '@/lib/session';
import { db } from '@/lib/db';
import { notifications, promoBanners, users, documents, orders, renewals, catalogPackages, quotes, type Company } from '@/lib/db/schema';
import { loadMyCompanies } from '@/lib/companies/load';
import { documentInScope, notificationInScope, orderInScope } from '@/lib/companies/scope';
import { formatMoney } from '@/lib/catalog/quote';
import { JURISDICTIONS } from '@/lib/jurisdictions';
import { getDocumentBadgeStatus } from '@/lib/vault/locker';
import { formatDate, WAITING_LABEL } from '@/lib/staff/ui';
import { loadChecklist } from '@/lib/catalog/load-checklist';
import { renewalName } from '@/lib/admin-ui/renewals';
import DocumentChecklist from '@/components/portal/DocumentChecklist';
import CompanyDetailsTask from '@/components/portal/CompanyDetailsTask';
import { companyDetailsOpen } from '@/lib/catalog/order';
import { nextClientAction } from '@/lib/catalog/checklist';
import { COMPANY_STAGES, STAGE_LABEL, shownStatus, type CompanyStage } from '@/lib/staff/stages';
import { buildPayNowUrl, canPay } from '@/lib/dashboard/pay-now';
import { RenewalPayments } from '@/components/portal/RenewalPayments';
import {
  Buildings,
  FolderOpen,
  CalendarCheck,
  SquaresFour,
  Bell,
  FileText,
  CurrencyDollar,
  WarningCircle,
  SealCheck,
  Receipt,
  Upload,
  CaretRight,
} from '@phosphor-icons/react/dist/ssr';

const QUICK_SERVICES = [
  { title: 'Start a company', href: '/services', Icon: Buildings },
  { title: 'Vault', href: '/vault', Icon: FolderOpen },
  { title: 'Resources', href: '/tools', Icon: SquaresFour },
];

function healthStatus(company: Company): { label: string; badge: string } {
  const shown = shownStatus(company);
  if (shown === 'cancelled') return { label: 'Cancelled', badge: 'badge-neutral' };
  if (shown === 'refunded') return { label: 'Refunded', badge: 'badge-neutral' };
  const expiry = company.license_expiry_date;
  if (expiry) {
    const daysLeft = Math.ceil((expiry.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
    if (daysLeft < 0) return { label: 'Renewal overdue', badge: 'badge-danger' };
    if (daysLeft < 30) return { label: 'Renewal due soon', badge: 'badge-accent' };
  }
  if (shown === 'active') return { label: 'Active', badge: 'badge-success' };
  if (shown === 'renewal_due') return { label: 'Renewal due', badge: 'badge-accent' };
  if (shown === 'suspended') return { label: 'Suspended', badge: 'badge-danger' };
  return { label: 'In progress', badge: 'badge-info' };
}

function daysUntil(date: Date): { label: string; badge: string } {
  const diff = Math.ceil((date.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  if (diff < 0) return { label: `${Math.abs(diff)} days overdue`, badge: 'badge-danger' };
  if (diff <= 7) return { label: `${diff} day${diff === 1 ? '' : 's'} left`, badge: 'badge-danger' };
  if (diff <= 30) return { label: `${diff} days left`, badge: 'badge-accent' };
  return { label: `${diff} days left`, badge: 'badge-success' };
}

function paymentBadge(status: string): { label: string; badge: string } {
  switch (status) {
    case 'paid': return { label: 'Paid', badge: 'badge-success' };
    case 'processing': return { label: 'Processing', badge: 'badge-accent' };
    case 'failed': return { label: 'Failed', badge: 'badge-danger' };
    case 'refunded': return { label: 'Refunded', badge: 'badge-neutral' };
    default: return { label: 'Unpaid', badge: 'badge-neutral' };
  }
}

const DOCUMENT_BADGE: Record<string, { label: string; badge: string }> = {
  verified: { label: 'Verified', badge: 'badge-success' },
  pending_review: { label: 'Under review', badge: 'badge-accent' },
  rejected: { label: 'Please re-upload', badge: 'badge-danger' },
  expired: { label: 'Expired', badge: 'badge-danger' },
};

const NOTIFICATION_DOT: Record<string, string> = {
  action_required: s.dotDanger,
  success: s.dotSuccess,
  warning: s.dotWarn,
};

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ company?: string }> }) {
  const wanted = (await searchParams).company;
  const session = await getServerSession();

  const [user] = session
    ? await db.select().from(users).where(eq(users.id, session.userId)).limit(1)
    : [];

  const { all, mine, selected: activeCompany, pending } = session
    ? await loadMyCompanies(session.userId, wanted)
    : { all: [], mine: [], selected: undefined, pending: [] };
  const companyIds = mine.map((c) => c.id);

  // Everything below is limited to the selected company (see lib/companies/scope).
  const scopedDocuments = session
    ? (
        await db
          .select()
          .from(documents)
          .where(and(eq(documents.user_id, session.userId), eq(documents.status, 'active')))
          .orderBy(desc(documents.created_at))
      ).filter((d) => documentInScope(d, activeCompany?.id, companyIds))
    : [];
  const recentDocuments = scopedDocuments.slice(0, 5);

  const recentOrders = session
    ? (await db.select().from(orders).where(eq(orders.user_id, session.userId)).orderBy(desc(orders.created_at)))
        .filter((o) => orderInScope(o, activeCompany?.id, companyIds))
        .slice(0, 5)
    : [];

  const allRenewals = activeCompany
    ? await db.select().from(renewals).where(eq(renewals.company_id, activeCompany.id)).orderBy(asc(renewals.due_date))
    : [];
  // Open deadlines first, soonest at the top; then the most recent finished ones.
  const isOpen = (r: (typeof allRenewals)[number]) => r.status !== 'paid' && r.status !== 'renewed';
  const deadlines = [...allRenewals.filter(isOpen), ...allRenewals.filter((r) => !isOpen(r)).reverse()].slice(0, 5);

  const recentNotifications = session
    ? (await db.select().from(notifications).where(eq(notifications.user_id, session.userId)).orderBy(desc(notifications.created_at)).limit(50))
        .filter((n) => notificationInScope(n, activeCompany?.id, companyIds))
        .slice(0, 5)
    : [];

  const [pkg] = activeCompany?.package_key
    ? await db
        .select({ name: catalogPackages.name })
        .from(catalogPackages)
        .where(and(eq(catalogPackages.jurisdiction, activeCompany.jurisdiction), eq(catalogPackages.key, activeCompany.package_key)))
        .limit(1)
    : [];

  // The checklist comes from managed catalog data and staff requests, not from anything hard-coded here.
  const checklist = activeCompany ? await loadChecklist(db, activeCompany) : [];
  const nextAction = nextClientAction(checklist);
  // First task after payment; it comes before document uploads.
  const needsNames = !!activeCompany?.package_key && !activeCompany.name_options?.length && companyDetailsOpen(activeCompany);
  const stageStep = activeCompany ? COMPANY_STAGES.indexOf(activeCompany.stage as CompanyStage) : -1;

  const now = new Date();
  const activeBanners = session
    ? await db
        .select()
        .from(promoBanners)
        .where(
          and(
            eq(promoBanners.active, true),
            lte(promoBanners.starts_at, now),
            or(isNull(promoBanners.ends_at), gte(promoBanners.ends_at, now))
          )
        )
        .orderBy(desc(promoBanners.starts_at))
        .limit(3)
    : [];

  // Paying through the order's own quote reopens that order instead of creating a second one.
  const liveQuotes = session
    ? await db
        .select({ id: quotes.id, jurisdiction: quotes.jurisdiction, orderId: quotes.order_id })
        .from(quotes)
        .where(and(eq(quotes.user_id, session.userId), gte(quotes.expires_at, now)))
    : [];

  const renewalDate = allRenewals.find(isOpen)?.due_date ?? activeCompany?.license_expiry_date;
  const firstName = user?.full_name?.split(' ')[0] || 'there';
  const soon = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const hasExpiringDocs = scopedDocuments.some((d) => d.expiry_date && d.expiry_date < soon && d.expiry_date > now);

  return (
    <div className="wrap admin-page">
      <PageHeader title="Dashboard" subtitle={`Welcome back, ${firstName}`} />

      {activeBanners.length > 0 && (
        <div className={s.banners}>
          {activeBanners.map((banner) => (
            <PromoBanner
              key={banner.id}
              banner={{ id: banner.id, title: banner.title, body: banner.body, link_url: banner.link_url }}
            />
          ))}
        </div>
      )}

      <div className={s.stack}>
        <CompanySwitcher companies={mine.map((c) => ({ id: c.id, name: c.company_name }))} selectedId={activeCompany?.id} pending={pending} />

        {/* Company status */}
        {activeCompany ? (
          <section className="card">
            <div className={s.head}>
              <h2>
                <Buildings size={20} />
                {activeCompany.company_name}
              </h2>
              <span className={`badge ${healthStatus(activeCompany).badge}`}>{healthStatus(activeCompany).label}</span>
            </div>
            <dl className={s.facts}>
              <div>
                <dt>Jurisdiction</dt>
                <dd>{JURISDICTIONS.find((j) => j.id === activeCompany.jurisdiction)?.name ?? activeCompany.jurisdiction}</dd>
              </div>
              {pkg && (
                <div>
                  <dt>Package</dt>
                  <dd>{pkg.name}</dd>
                </div>
              )}
              <div>
                <dt>Incorporation date</dt>
                <dd>{activeCompany.incorporation_date ? formatDate(activeCompany.incorporation_date) : 'Not incorporated yet'}</dd>
              </div>
              <div>
                <dt>Renewal date</dt>
                <dd>{renewalDate ? formatDate(renewalDate) : 'Not set yet'}</dd>
              </div>
            </dl>
            <div className={s.actions}>
              <Link href={`/api/companies/good-standing?companyId=${activeCompany.id}`} className="btn btn-outline">
                <SealCheck size={18} />
                Download status summary
              </Link>
            </div>
          </section>
        ) : (
          <section className="card">
            <EmptyState
              icon={<Buildings size={24} weight="duotone" />}
              title="No company yet"
              description="Start a new company with us, or tell us about one you already have."
              action={
                <div className={s.actions}>
                  <Link href="/services" className="btn btn-primary">Start a company</Link>
                  <Link href="/dashboard/import-company" className="btn btn-outline">Bring your company</Link>
                </div>
              }
            />
          </section>
        )}

        {/* Pipeline progress */}
        {activeCompany && needsNames && (
          <section className="card" aria-labelledby="first-task">
            <div className={s.head}>
              <h2 id="first-task">
                <WarningCircle size={20} />
                Action needed: your company names
              </h2>
            </div>
            <CompanyDetailsTask companyId={activeCompany.id} activity={activeCompany.business_activity ?? ''} />
          </section>
        )}

        {activeCompany && !needsNames && nextAction && (
          <section className="card" role="status">
            <div className={s.head}>
              <h2>
                <WarningCircle size={20} />
                Action needed
              </h2>
            </div>
            <p style={{ margin: 0 }}>
              {nextAction.status === 'rejected'
                ? `Please upload "${nextAction.label}" again${nextAction.reason ? `: ${nextAction.reason}` : '.'}`
                : `Please upload "${nextAction.label}" so we can continue your application.`}
            </p>
          </section>
        )}

        {activeCompany && (
          <section className="card">
            <div className={s.head}>
              <h2>Application progress</h2>
              {activeCompany.on_hold && <span className="badge badge-accent">On hold</span>}
            </div>
            {stageStep < 0 ? (
              <p style={{ margin: 0 }}>This application is {STAGE_LABEL[activeCompany.stage].toLowerCase()}.</p>
            ) : (
              <PipelineStepTracker steps={COMPANY_STAGES.map((st) => STAGE_LABEL[st])} currentStep={stageStep} />
            )}
            {activeCompany.waiting_on && (
              <p className={s.rowMeta} style={{ marginTop: 12 }}>
                Waiting on: {activeCompany.waiting_on === 'client' ? 'you' : WAITING_LABEL[activeCompany.waiting_on].toLowerCase()}
              </p>
            )}
            <ProgressEstimate company={activeCompany} />
          </section>
        )}

        {activeCompany && checklist.length > 0 && (
          <section className="card" id="documents">
            <div className={s.head}>
              <h2>
                <FileText size={20} />
                Documents we need
              </h2>
            </div>
            <DocumentChecklist companyId={activeCompany.id} items={checklist} />
          </section>
        )}

        {activeCompany && <RenewalPayments company={activeCompany} renewals={allRenewals} />}

        {/* Deadlines */}
        {deadlines.length > 0 && (
          <section className="card" id="renewals">
            <div className={s.head}>
              <h2>
                <CalendarCheck size={20} />
                Upcoming deadlines
              </h2>
            </div>
            <ul className={s.list}>
              {deadlines.map((r) => {
                const d = daysUntil(r.due_date);
                const pill =
                  r.status === 'renewed' ? { label: 'Completed', badge: 'badge-success' }
                  : r.status === 'paid' ? { label: 'Paid', badge: 'badge-success' }
                  : d;
                return (
                  <li key={r.id} className={s.row}>
                    <div className={s.rowText}>
                      <p className={s.rowTitle}>{renewalName(r.renewal_type)} {r.renewal_year}</p>
                      <p className={s.rowMeta}>{formatDate(r.due_date)}</p>
                    </div>
                    <span className={`badge ${pill.badge}`}>{pill.label}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* Documents */}
        <section className="card">
          <div className={s.head}>
            <h2>
              <FolderOpen size={20} />
              My documents
            </h2>
            <Link href="/vault" className={s.link}>
              View all <CaretRight size={14} />
            </Link>
          </div>

          {hasExpiringDocs && (
            <div className="admin-callout is-warn" style={{ marginBottom: 'var(--space-4)' }}>
              <WarningCircle size={18} />
              <span>Some documents are expiring soon. Please re-upload updated copies.</span>
            </div>
          )}

          {recentDocuments.length === 0 ? (
            <EmptyState
              icon={<FolderOpen size={24} weight="duotone" />}
              title="No documents yet"
              description="Files you upload and documents we send you appear here."
              action={
                <Link href="/vault" className="btn btn-primary">
                  <Upload size={18} />
                  Upload documents
                </Link>
              }
            />
          ) : (
            <>
              <ul className={s.list}>
                {recentDocuments.map((doc) => {
                  const state = DOCUMENT_BADGE[getDocumentBadgeStatus(doc, now)] ?? DOCUMENT_BADGE.pending_review;
                  return (
                    <li key={doc.id} className={s.row}>
                      <div className={s.rowMain}>
                        <FileText size={20} />
                        <div className={s.rowText}>
                          <p className={s.rowTitle}>{doc.file_name}</p>
                          <p className={s.rowMeta}>
                            {formatDate(doc.created_at)}
                            {doc.expiry_date && ` · Expires ${formatDate(doc.expiry_date)}`}
                          </p>
                        </div>
                      </div>
                      <span className={`badge ${state.badge}`}>{state.label}</span>
                    </li>
                  );
                })}
              </ul>
              {nextAction && (
                <div className={s.actions}>
                  <a href="#documents" className="btn btn-outline">
                    <Upload size={18} />
                    Upload next required document
                  </a>
                </div>
              )}
            </>
          )}
        </section>

        {/* Payments */}
        <section className="card">
          <div className={s.head}>
            <h2>
              <CurrencyDollar size={20} />
              Payments &amp; invoices
            </h2>
          </div>

          {recentOrders.length === 0 ? (
            <EmptyState
              icon={<CurrencyDollar size={24} weight="duotone" />}
              title="No payments yet"
              description="Payments and invoices appear here after you order."
            />
          ) : (
            <ul className={s.list}>
              {recentOrders.map((o) => {
                const pay = paymentBadge(o.payment_status);
                return (
                  <li key={o.id} className={s.row}>
                    <div className={s.rowMain}>
                      <Receipt size={20} />
                      <div className={s.rowText}>
                        <p className={s.rowTitle}>
                          {o.order_type.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                        </p>
                        <p className={s.rowMeta}>
                          {formatMoney(o.amount_total, o.currency)} · {formatDate(o.created_at)}
                        </p>
                      </div>
                    </div>
                    <div className={s.rowEnd}>
                      <span className={`badge ${pay.badge}`}>{pay.label}</span>
                      {o.payment_status === 'paid' && (
                        <a href={`/api/orders/${o.id}/invoice`} className={s.link}>
                          Invoice (PDF)
                        </a>
                      )}
                      {canPay(o.payment_status) && (
                        <Link href={buildPayNowUrl(o, all, liveQuotes.find((q) => q.orderId === o.id))} className="btn btn-primary">
                          {o.payment_status === 'failed' ? 'Try payment again' : 'Pay now'}
                        </Link>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Notifications */}
        <section className="card">
          <div className={s.head}>
            <h2>
              <Bell size={20} />
              Updates &amp; alerts
            </h2>
            {recentNotifications.length > 0 && (
              <Link href="/notifications" className={s.link}>
                View all <CaretRight size={14} />
              </Link>
            )}
          </div>

          {recentNotifications.length === 0 ? (
            <EmptyState
              icon={<Bell size={24} weight="duotone" />}
              title="No updates yet"
              description="Updates about your companies and documents appear here."
            />
          ) : (
            <ul className={s.list}>
              {recentNotifications.map((n) => (
                <li key={n.id} className={s.row}>
                  <div className={s.rowMain}>
                    <span className={`${s.dot} ${NOTIFICATION_DOT[n.type] ?? ''}`} aria-hidden="true" />
                    <div className={s.rowText}>
                      <p className={s.rowTitle}>{n.title}</p>
                      <p className={s.rowMeta}>{n.message}</p>
                      <p className={s.rowMeta}>{formatDate(n.created_at)}</p>
                    </div>
                  </div>
                  {!n.is_read && <span className="badge badge-accent">New</span>}
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Quick services */}
        <section>
          <div className="admin-section-head">
            <h2>Quick services</h2>
          </div>
          <div className={s.tiles}>
            {QUICK_SERVICES.map(({ title, href, Icon }) => (
              <Link key={href} href={href} className={s.tile}>
                <Icon size={20} weight="duotone" />
                {title}
              </Link>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
