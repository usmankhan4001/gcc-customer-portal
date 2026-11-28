/** Finished documents (staff deliverables), grouped into the vault folders from the requirements. */

const FOLDER_OF: Record<string, string> = {
  certificate_of_incorporation: 'Incorporation',
  trade_license: 'Incorporation',
  moa_aoa: 'Incorporation',
  share_certificate: 'Incorporation',
  nominee_poa: 'Agreements',
  bank_document: 'Bank',
  tax_certificate: 'Tax and compliance',
};
// There is no invoice category yet, so there is no Invoices folder.
const ORDER = ['Incorporation', 'Agreements', 'Bank', 'Tax and compliance', 'Other'];

export function finishedFolders<T extends { kind: string; category: string }>(documents: T[]) {
  const finished = documents.filter((d) => d.kind === 'deliverable');
  return ORDER.map((name) => ({ name, documents: finished.filter((d) => (FOLDER_OF[d.category] ?? 'Other') === name) })).filter(
    (f) => f.documents.length > 0,
  );
}
