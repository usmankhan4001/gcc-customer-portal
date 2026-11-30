import { NextRequest, NextResponse } from 'next/server';
import { desc, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { documents, documentVersions, users } from '@/lib/db/schema';
import { getServerSession } from '@/lib/session';
import { getFileInfo, storageConfigured } from '@/lib/r2';
import { recordAudit } from '@/lib/staff/audit';
import { fileProblem, limitProblem, replacedBy, resolveUpload } from '@/lib/vault/upload';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/**
 * Step 2 of an upload: once storage really holds the file, save the document and supersede the one it replaces,
 * in one transaction. Repeating the call for the same file changes nothing.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const session = await getServerSession();
    if (!session) return bad('Unauthorized', 401);

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return bad('Invalid request');

    // Only a key this client was given an upload link for.
    const key = typeof body.r2_key === 'string' ? body.r2_key : '';
    const prefix = `vault/${session.userId}/`;
    if (!key.startsWith(prefix) || !/^\d{4}\/\d{2}\/[a-zA-Z0-9._-]+$/.test(key.slice(prefix.length))) return bad('Unknown upload.');
    if (!storageConfigured()) return bad('File storage is not set up yet. The document was not saved.', 503);

    const upload = await resolveUpload(session.userId, body);
    if (!upload.ok) return bad(upload.error, upload.status);

    const file = await getFileInfo(key);
    if (!file) return bad('The file did not arrive. Upload it again.', 409);
    const problem = fileProblem(file.size, file.contentType);
    if (problem) return bad(problem, 409);

    const result = await db.transaction(async (tx) => {
      // Locking the account serialises its uploads, so two cannot pass the limit or replace the same document.
      await tx.select({ id: users.id }).from(users).where(eq(users.id, session.userId)).for('update').limit(1);
      const [saved] = await tx.select({ id: documents.id }).from(documents).where(eq(documents.r2_key, key)).limit(1);
      if (saved) return { id: saved.id };

      const existing = await replacedBy(tx, upload);
      const full = await limitProblem(tx, session.userId, Boolean(existing));
      if (full) return { error: full };

      // The replaced file is kept as a version instead of being overwritten.
      if (existing) {
        const [latest] = await tx
          .select({ version_number: documentVersions.version_number })
          .from(documentVersions)
          .where(eq(documentVersions.document_id, existing.id))
          .orderBy(desc(documentVersions.version_number))
          .limit(1);
        await tx.insert(documentVersions).values({
          document_id: existing.id,
          version_number: (latest?.version_number ?? 1) + 1,
          r2_key: existing.r2_key,
          file_name: existing.file_name,
          uploaded_by: session.userId,
        });
        await tx.update(documents).set({ status: 'superseded' }).where(eq(documents.id, existing.id));
      }

      const [row] = await tx
        .insert(documents)
        .values({
          user_id: session.userId,
          company_id: upload.company?.id,
          file_name: upload.fileName,
          r2_key: key,
          category: upload.category,
          requirement_key: upload.requirementKey,
          mime_type: file.contentType,
          file_size_bytes: file.size,
          status: 'active',
          expiry_date: upload.expiry,
          uploaded_by: session.userId,
        })
        .returning();
      await recordAudit(tx, { userId: session.userId, name: session.email || null, role: session.role }, {
        action: 'document.uploaded',
        entityType: 'document',
        entityId: row.id,
        companyId: upload.company?.id,
        details: { fileName: upload.fileName, category: upload.category, ...(existing ? { replaces: existing.id } : {}) },
      });
      return { id: row.id };
    });

    return 'error' in result ? bad(result.error!, 403) : NextResponse.json({ document_id: result.id });
  } catch (error) {
    console.error('[vault/confirm] Error:', error);
    return bad('The document could not be saved. Please try again.', 500);
  }
}
