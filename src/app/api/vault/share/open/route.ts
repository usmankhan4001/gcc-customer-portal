import { NextResponse } from 'next/server';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { verifyPassword } from '@/lib/auth';
import { db } from '@/lib/db';
import { documentAccessLog, documents, shareableLinks } from '@/lib/db/schema';
import { getPresignedDownloadUrl, storageConfigured } from '@/lib/r2';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { recordAudit } from '@/lib/staff/audit';
import { findShareLink, logRefusedAccess } from '@/lib/vault/share';

const URL_TTL_SECONDS = 300; // short, so withdrawing a link takes effect quickly
const WINDOW = 15 * 60 * 1000;
const bad = (error: string, status: number) => NextResponse.json({ error }, { status });

/**
 * POST /api/vault/share/open  { token, password? }  -> { files: [{ name, url }] }
 * Public: the token (and password, when set) is the permission. Exposes only the documents on the link.
 */
export async function POST(request: Request) {
  try {
    if (!rateLimit(`share-open:${clientIp(request)}`, 60, WINDOW)) return bad('Too many attempts. Try again later.', 429);
    const body = await request.json().catch(() => null);
    const found = await findShareLink(body?.token);
    if (!found) return bad('This link is not valid.', 404);
    const { link, state } = found;
    if (state !== 'ok') {
      await logRefusedAccess(link);
      return bad('This link has expired or was withdrawn. Ask the sender for a new one.', 404);
    }
    if (link.password_hash) {
      if (typeof body.password !== 'string' || !body.password) return bad('Enter the password for this link.', 401);
      if (!rateLimit(`share-password:${link.id}`, 10, WINDOW)) return bad('Too many password attempts. Try again in 15 minutes.', 429);
      if (!verifyPassword(body.password, link.password_hash)) {
        await logRefusedAccess(link);
        return bad('That password is not correct.', 401);
      }
    }
    if (!storageConfigured()) return bad('Downloads are unavailable right now. Please try again later.', 503);

    const ids = link.pack_document_ids ?? [link.document_id];
    const shared = await db
      .select()
      .from(documents)
      // The owner check keeps a link from ever reaching someone else's file.
      .where(and(inArray(documents.id, ids), eq(documents.user_id, link.created_by)));
    if (!shared.length) return bad('These documents are no longer available.', 404);

    // Log first: if the log cannot be written, no link is issued.
    await db.transaction(async (tx) => {
      for (const document of shared) {
        await recordAudit(tx, { userId: null, name: 'Share link', role: 'shared_link' }, {
          action: 'document.viewed',
          entityType: 'document',
          entityId: document.id,
          companyId: document.company_id,
          details: { fileName: document.file_name, category: document.category, linkId: link.id },
        });
        await tx.insert(documentAccessLog).values({ document_id: document.id, action: 'viewed' });
      }
      await tx
        .update(shareableLinks)
        .set({ access_count: sql`${shareableLinks.access_count} + 1` })
        .where(eq(shareableLinks.id, link.id));
    });

    const files = await Promise.all(
      shared.map(async (d) => ({ name: d.file_name, url: await getPresignedDownloadUrl(d.r2_key, URL_TTL_SECONDS) })),
    );
    return NextResponse.json({ files }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[vault/share/open] Error:', error);
    return bad('Something went wrong. Please try again.', 500);
  }
}
