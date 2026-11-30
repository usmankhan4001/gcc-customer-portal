/** Which of a client's own rows belong on screen when one company is selected. Client-safe and pure. */

/** The selected company, remembered between pages. A preference only: it is always matched against the client's own rows. */
export const COMPANY_COOKIE = 'gcc_company';

/** The first wanted id that is one of these companies, else the newest (lists arrive newest first). */
export function pickCompany<T extends { id: string }>(companies: T[], ...wanted: (string | null | undefined)[]): T | undefined {
  for (const id of wanted) {
    const hit = companies.find((c) => c.id === id);
    if (hit) return hit;
  }
  return companies[0];
}

type Doc = { company_id: string | null };

/** No company, or an unpaid draft: the file belongs to none of the client's companies. */
export function isUnlinked(doc: Doc, companyIds: string[]): boolean {
  return !doc.company_id || !companyIds.includes(doc.company_id);
}

/** An unlinked file is shown with the only company there is; with two or more it belongs to none of them. */
export function documentInScope(doc: Doc, selectedId: string | undefined, companyIds: string[]): boolean {
  return isUnlinked(doc, companyIds) ? companyIds.length <= 1 : doc.company_id === selectedId;
}

/** Orders of the selected company, plus unpaid drafts (their company is not one of the client's companies yet). */
export function orderInScope(order: { company_id: string }, selectedId: string | undefined, companyIds: string[]): boolean {
  return order.company_id === selectedId || !companyIds.includes(order.company_id);
}

/** Hides a message that links to a different company of this client; general messages stay. */
export function notificationInScope(n: { link_url: string | null }, selectedId: string | undefined, companyIds: string[]): boolean {
  const linked = n.link_url?.match(/[?&]company=([^&#]+)/)?.[1];
  return !linked || linked === selectedId || !companyIds.includes(linked);
}
