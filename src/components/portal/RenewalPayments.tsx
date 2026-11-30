import Link from 'next/link';
import { CurrencyDollar } from '@phosphor-icons/react/dist/ssr';
import { canRemind, renewalName } from '@/lib/admin-ui/renewals';
import { formatMoney } from '@/lib/catalog/quote';
import type { Company, Renewal } from '@/lib/db/schema';
import { formatDate } from '@/lib/staff/ui';
import { PayRenewalButton } from './PayRenewalButton';
import s from './dash.module.css';

/**
 * Open renewals of the company on screen, with a Pay button where staff have set a fee. A server component, so
 * the company row (which holds internal notes) never reaches the browser. The caller passes only the signed-in
 * client's own rows, and the pay route checks ownership again.
 */
export function RenewalPayments({ company, renewals }: { company: Company; renewals: Renewal[] }) {
  const open = renewals
    .filter((r) => canRemind(r.status, company.status, company.stage))
    .sort((a, b) => a.due_date.getTime() - b.due_date.getTime());
  if (!open.length) return null;

  return (
    <section className="card" id="renewal-payments" aria-labelledby="renewal-payments-title">
      <div className={s.head}>
        <h2 id="renewal-payments-title">
          <CurrencyDollar size={20} />
          Renewal payments
        </h2>
      </div>
      <ul className={s.list}>
        {open.map((r) => {
          const label = `${renewalName(r.renewal_type)} ${r.renewal_year}`;
          return (
            <li key={r.id} className={s.row}>
              <div className={s.rowText}>
                <p className={s.rowTitle}>{label}</p>
                <p className={s.rowMeta}>
                  Due {formatDate(r.due_date)}
                  {r.fee_cents ? ` · ${formatMoney(r.fee_cents, 'usd')}` : ''}
                </p>
              </div>
              {r.fee_cents ? (
                <PayRenewalButton renewalId={r.id} label={label} />
              ) : (
                <p className={s.rowMeta}>
                  Online payment is not available yet. <Link href="/support" className={s.link}>Contact support</Link>
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
