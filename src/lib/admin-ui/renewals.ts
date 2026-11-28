/** Display rules for the admin Renewals page. */

export const RENEWAL_WINDOWS = [30, 60, 90] as const;

/** The 30 / 60 / 90 filter from the URL, or null for every renewal. */
export function parseWindow(value: unknown): (typeof RENEWAL_WINDOWS)[number] | null {
  return RENEWAL_WINDOWS.find((w) => String(w) === value) ?? null;
}

export const RENEWAL_TYPES = ['annual_return', 'registered_office', 'nominee', 'tax_return'] as const;
export type RenewalType = (typeof RENEWAL_TYPES)[number];

export const RENEWAL_TYPE_LABEL: Record<RenewalType, string> = {
  annual_return: 'Annual return',
  registered_office: 'Registered office',
  nominee: 'Nominee',
  tax_return: 'Tax return',
};

/** "Annual return", or "Renewal" for a row recorded without a type. */
export const renewalName = (type: RenewalType | null | undefined) => (type ? RENEWAL_TYPE_LABEL[type] : 'Renewal');

export const RENEWAL_STATUS_LABEL: Record<string, string> = {
  upcoming: 'Not invoiced',
  invoiced: 'Invoiced',
  paid: 'Paid',
  overdue: 'Overdue',
  renewed: 'Renewed',
};

/** Badge for the due date, from calendar days left (negative = overdue). */
export function dueBadge(days: number): { label: string; cls: string } {
  if (days < 0) return { label: `${-days} day${days === -1 ? '' : 's'} overdue`, cls: 'badge badge-danger' };
  if (days === 0) return { label: 'Due today', cls: 'badge badge-danger' };
  return { label: `${days} day${days === 1 ? '' : 's'} left`, cls: days <= 30 ? 'badge badge-accent' : 'badge badge-info' };
}

/** A paid or finished renewal, or an unpaid or ended company, is never reminded. */
export function canRemind(renewalStatus: string, companyStatus: string, stage: string): boolean {
  return (
    !['paid', 'renewed'].includes(renewalStatus) &&
    !['lead', 'archived'].includes(companyStatus) &&
    !['cancelled', 'refunded'].includes(stage)
  );
}

const DELIVERY: Record<string, string> = { sent: 'sent', failed: 'failed', not_sent: 'not sent' };

export function deliveryLabel(email: string | null, whatsapp: string | null): string {
  return `Email ${DELIVERY[email ?? 'not_sent']}, WhatsApp ${DELIVERY[whatsapp ?? 'not_sent']}`;
}
