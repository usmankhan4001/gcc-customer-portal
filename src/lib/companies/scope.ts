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

/** A file with no company is shown with the only company there is; with two or more it belongs to none of them. */
export function documentInScope(doc: { company_id: string | null }, selectedId: string | undefined, companyCount: number): boolean {
  return doc.company_id ? doc.company_id === selectedId : companyCount <= 1;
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
