/** What a client upload is, checked the same way before the upload link is issued and before the row is saved. */
import { and, count, desc, eq, isNull, ne, or } from 'drizzle-orm';
import { db } from '@/lib/db';
import { catalogDocumentRequirements, companies, documentRequests, documents } from '@/lib/db/schema';
import { CUSTOM_PREFIX, UPLOAD_MIME_TYPES } from '@/lib/catalog/checklist';
import { MAX_FILE_SIZE, parseExpiry } from './rules';
import { lockerLimitsFor } from './tier';

type Executor = Pick<typeof db, 'select'>;
type Category = (typeof documents.category.enumValues)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (error: string, status = 400) => ({ ok: false as const, error, status });

/** Why this file may not be stored, or null. */
export function fileProblem(size: unknown, mimeType: unknown): string | null {
  if (typeof mimeType !== 'string' || !(UPLOAD_MIME_TYPES as readonly string[]).includes(mimeType)) {
    return 'Upload a PDF, JPG, PNG, WebP or HEIC file.';
  }
  if (!Number.isInteger(size) || (size as number) < 1) return 'That file is empty.';
  return (size as number) > MAX_FILE_SIZE ? `File size exceeds maximum of ${MAX_FILE_SIZE / 1024 / 1024}MB` : null;
}

export async function resolveUpload(userId: string, body: Record<string, unknown>) {
  const fileName = typeof body.file_name === 'string' ? body.file_name.trim() : '';
  const requirementKey = typeof body.requirement_key === 'string' ? body.requirement_key : '';
  const category = typeof body.category === 'string' ? body.category : requirementKey ? 'other' : '';
  if (!fileName || fileName.length > 255 || !category) return fail('Missing required fields: category, file_name');
  const expiry = parseExpiry(body.expiry_date);
  if (expiry === 'invalid') return fail('Enter the expiry date as a real date.');

  // Checklist upload: the file answers one catalog requirement, or one document staff asked for, of one of the
  // client's own paid companies.
  let requirement: { key: string; category: string } | undefined;
  let company: typeof companies.$inferSelect | undefined;
  if (requirementKey) {
    const companyId = typeof body.company_id === 'string' ? body.company_id : '';
    if (!UUID.test(companyId)) return fail('Company not found', 404);
    [company] = await db
      .select()
      .from(companies)
      .where(and(eq(companies.id, companyId), eq(companies.user_id, userId), ne(companies.status, 'lead')))
      .limit(1);
    if (!company) return fail('Company not found', 404);
    if (requirementKey.startsWith(CUSTOM_PREFIX)) {
      const [asked] = await db
        .select({ key: documentRequests.requirement_key })
        .from(documentRequests)
        .where(and(eq(documentRequests.company_id, company.id), eq(documentRequests.requirement_key, requirementKey)))
        .limit(1);
      requirement = asked && { key: asked.key, category: 'other' };
    } else {
      [requirement] = await db
        .select()
        .from(catalogDocumentRequirements)
        .where(
          and(
            eq(catalogDocumentRequirements.jurisdiction, company.jurisdiction),
            eq(catalogDocumentRequirements.key, requirementKey),
            eq(catalogDocumentRequirements.active, true),
            or(isNull(catalogDocumentRequirements.package_key), eq(catalogDocumentRequirements.package_key, company.package_key ?? '')),
          ),
        )
        .limit(1);
    }
    if (!requirement) return fail('Unknown document requirement');
  } else {
    if (!(documents.category.enumValues as string[]).includes(category)) return fail('Unknown document category.');
    [company] = await db
      .select()
      .from(companies)
      .where(and(eq(companies.user_id, userId), ne(companies.status, 'lead')))
      .orderBy(desc(companies.created_at))
      .limit(1);
  }

  return {
    ok: true as const,
    company,
    requirementKey: requirement?.key,
    category: (requirement?.category ?? category) as Category,
    fileName,
    expiry,
  };
}

export type Upload = Extract<Awaited<ReturnType<typeof resolveUpload>>, { ok: true }>;

/** The document this upload replaces: same company and requirement (or category). */
export async function replacedBy(exec: Executor, upload: Upload) {
  if (!upload.company) return undefined;
  const [existing] = await exec
    .select()
    .from(documents)
    .where(
      and(
        eq(documents.company_id, upload.company.id),
        upload.requirementKey ? eq(documents.requirement_key, upload.requirementKey) : eq(documents.category, upload.category),
        eq(documents.status, 'active'),
        // A client upload never replaces a finished document staff delivered.
        eq(documents.kind, 'client_upload'),
      ),
    )
    .limit(1);
  return existing;
}

/** The message to show when one more document would pass the tier limit. A replacement never does. */
export async function limitProblem(exec: Executor, userId: string, replaces: boolean): Promise<string | null> {
  if (replaces) return null;
  const { maxDocuments } = await lockerLimitsFor(userId, exec);
  if (maxDocuments === null) return null;
  const [{ held }] = await exec
    .select({ held: count() })
    .from(documents)
    .where(and(eq(documents.user_id, userId), eq(documents.kind, 'client_upload'), eq(documents.status, 'active')));
  return held < maxDocuments
    ? null
    : `Your document locker is full: it holds up to ${maxDocuments} documents. Contact support if you need more.`;
}
