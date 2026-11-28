import { and, eq } from 'drizzle-orm';
import type { db } from '@/lib/db';
import { catalogDocumentRequirements, documentRequests, documents } from '@/lib/db/schema';
import { buildChecklist } from './checklist';

type Executor = Pick<typeof db, 'select'>;

/** One company's checklist: the catalog list for its package, plus whatever staff asked for. */
export async function loadChecklist(exec: Executor, company: { id: string; jurisdiction: string; package_key: string | null }) {
  const requirements = company.package_key
    ? await exec
        .select()
        .from(catalogDocumentRequirements)
        .where(and(eq(catalogDocumentRequirements.jurisdiction, company.jurisdiction), eq(catalogDocumentRequirements.active, true)))
    : [];
  const uploads = await exec
    .select({
      id: documents.id,
      requirement_key: documents.requirement_key,
      review_status: documents.review_status,
      rejection_reason: documents.rejection_reason,
      created_at: documents.created_at,
    })
    .from(documents)
    .where(and(eq(documents.company_id, company.id), eq(documents.kind, 'client_upload'), eq(documents.status, 'active')));
  const requests = await exec.select().from(documentRequests).where(eq(documentRequests.company_id, company.id));
  return buildChecklist(company.package_key ?? '', requirements, uploads, requests);
}
