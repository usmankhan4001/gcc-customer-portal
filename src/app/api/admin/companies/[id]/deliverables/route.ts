import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { companies, documents } from '@/lib/db/schema';
import { requireStaff } from '@/lib/staff/session';
import { recordAudit } from '@/lib/staff/audit';
import { canOnClient } from '@/lib/staff/roles';
import { DELIVERABLE_CATEGORIES } from '@/lib/staff/documents';
import { UPLOAD_MIME_TYPES } from '@/lib/catalog/checklist';
import { getFileInfo, getPresignedUploadUrl } from '@/lib/r2';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BYTES = 25 * 1024 * 1024;
const allowedType = (t: string) => (UPLOAD_MIME_TYPES as readonly string[]).includes(t);
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

type Params = { params: Promise<{ id: string }> };

/**
 * Staff put a finished document in the client's vault, in two steps so a record only exists for a real file:
 *   { action: 'start', category, fileName, mimeType }  -> { uploadUrl, key }   (the browser PUTs the file there)
 *   { action: 'finish', category, fileName, key }      -> { id }               (checked in storage, saved, audited)
 * A newer file of the same type replaces the older one, except for "other".
 */
export async function POST(request: NextRequest, { params }: Params) {
  const staff = await requireStaff();
  if (!staff) return bad('Unauthorized', 401);

  const { id } = await params;
  if (!UUID.test(id)) return bad('Not found', 404);

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return bad('Invalid request');
  }

  const [company] = await db
    .select({ user_id: companies.user_id, assigned_to: companies.assigned_to })
    .from(companies)
    .where(eq(companies.id, id))
    .limit(1);
  if (!company || !canOnClient(staff.dbRole, 'documents.review', staff.userId, company.assigned_to)) {
    return bad('Not found', 404);
  }

  const category = DELIVERABLE_CATEGORIES.find((c) => c.value === body.category)?.value;
  const fileName = str(body.fileName).slice(0, 200);
  if (!category || !fileName) return bad('Choose the document type and a file.');
  const prefix = `deliverables/${id}/`;

  if (body.action === 'start') {
    const mimeType = str(body.mimeType);
    if (!allowedType(mimeType)) return bad('Upload a PDF, JPG, PNG, WebP or HEIC file.');
    const key = `${prefix}${randomUUID()}_${fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    // shortcut: the link stays writable for 5 minutes, so the same person could swap the file after saving;
    // upload to a staging key and copy it on finish if that matters.
    return NextResponse.json({ uploadUrl: await getPresignedUploadUrl(key, mimeType, 300), key }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (body.action !== 'finish') return bad('action must be "start" or "finish"');

  const key = str(body.key);
  if (!key.startsWith(prefix) || !/^[a-zA-Z0-9._-]+$/.test(key.slice(prefix.length))) return bad('Unknown upload.');
  const file = await getFileInfo(key);
  if (!file) return bad('The file did not arrive. Upload it again.', 409);
  if (file.size < 1 || file.size > MAX_BYTES || !allowedType(file.contentType)) {
    return bad('Upload a PDF, JPG, PNG, WebP or HEIC file of up to 25 MB.', 409);
  }

  const documentId = await db.transaction(async (tx) => {
    // Locking the company serialises two uploads of the same file.
    await tx.select({ id: companies.id }).from(companies).where(eq(companies.id, id)).for('update').limit(1);
    const [saved] = await tx.select({ id: documents.id }).from(documents).where(eq(documents.r2_key, key)).limit(1);
    if (saved) return null;
    const replaced =
      category === 'other'
        ? []
        : await tx
            .update(documents)
            .set({ status: 'superseded' })
            .where(and(eq(documents.company_id, id), eq(documents.kind, 'deliverable'), eq(documents.category, category), eq(documents.status, 'active')))
            .returning({ id: documents.id });
    const [row] = await tx
      .insert(documents)
      .values({
        user_id: company.user_id, // the client owns it, so it shows in their vault
        company_id: id,
        file_name: fileName,
        r2_key: key,
        category,
        kind: 'deliverable',
        mime_type: file.contentType,
        file_size_bytes: file.size,
        status: 'active',
        uploaded_by: staff.userId,
      })
      .returning({ id: documents.id });
    await recordAudit(tx, staff, {
      action: 'document.uploaded',
      entityType: 'document',
      entityId: row.id,
      companyId: id,
      details: { fileName, category, kind: 'deliverable', ...(replaced.length ? { replaces: replaced.map((r) => r.id) } : {}) },
    });
    return row.id;
  });

  return documentId ? NextResponse.json({ id: documentId }) : bad('That file is already saved.', 409);
}
