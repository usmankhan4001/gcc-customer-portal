export interface PayNowOrder {
  id: string;
  company_id?: string | null;
  order_type?: string | null;
}

export interface PayNowCompany {
  id: string;
  jurisdiction?: string | null;
}

/** An unpaid order, or one whose checkout failed or expired, can still be paid. */
export const canPay = (paymentStatus: string) => paymentStatus === 'unpaid' || paymentStatus === 'failed';

/**
 * Resolves the jurisdiction slug for an order.
 * - If an array of companies is provided, matches the company by order.company_id.
 * - If not matched or array is empty, falls back to the first company with a jurisdiction or single company.
 * - If no jurisdiction is found, falls back to default 'uae'.
 * - Guarantees that order IDs (UUIDs) are never treated as jurisdictions.
 */
export function resolveOrderJurisdiction(
  order: PayNowOrder,
  companyOrList?: PayNowCompany | PayNowCompany[] | null
): string {
  if (!companyOrList) return 'uae';

  if (Array.isArray(companyOrList)) {
    const match = companyOrList.find((c) => c && c.id === order.company_id);
    if (match?.jurisdiction && match.jurisdiction.trim()) {
      return match.jurisdiction.trim();
    }
    const fallback = companyOrList.find((c) => Boolean(c?.jurisdiction && c.jurisdiction.trim()));
    return fallback?.jurisdiction ? fallback.jurisdiction.trim() : 'uae';
  }

  if (companyOrList.jurisdiction && companyOrList.jurisdiction.trim()) {
    return companyOrList.jurisdiction.trim();
  }

  return 'uae';
}

/**
 * Builds the Pay Now checkout URL for an unpaid order.
 * Uses the jurisdiction identifier (e.g. 'uae', 'hong-kong', 'singapore')
 * and returns `/checkout/${jurisdiction}`. A renewal is paid from the company's renewals block instead.
 * The order ID is never used in the checkout URL.
 * Given the order's own unexpired quote, the client goes back to its payment step, which reuses the same order.
 */
export function buildPayNowUrl(
  order: PayNowOrder,
  companyOrList?: PayNowCompany | PayNowCompany[] | null,
  quote?: { id: string; jurisdiction: string }
): string {
  if (order.order_type === 'renewal') return `/dashboard?company=${order.company_id}#renewal-payments`;
  if (quote) return `/start/${encodeURIComponent(quote.jurisdiction)}/order?quote=${encodeURIComponent(quote.id)}`;
  const jurisdiction = resolveOrderJurisdiction(order, companyOrList);
  return `/checkout/${encodeURIComponent(jurisdiction.toLowerCase())}`;
}
