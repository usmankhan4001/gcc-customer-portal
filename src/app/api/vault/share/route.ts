import { NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { hashPassword } from '@/lib/auth';
import { db } from '@/lib/db';
import { documents, shareableLinks } from '@/lib/db/schema';
import { getServerSession } from '@/lib/session';
import { recordAudit } from '@/lib/staff/audit';
import { hashShareToken } from '@/lib/vault/rules';
import { lockerLimitsFor } from '@/lib/vault/tier';

const LINK_TTL_DAYS = 7;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/**
 * POST /api/vault/share  { document_id } or { document_ids: [...] } (a bank-ready pack), password?
 * The link is returned once; only a hash of its token is stored.
 */
export async function POST(request: Request) {
  const session = await getServerSession();
  if (!session) return bad('Unauthorized', 401);

  const body = await request.json().catch(() => null);
  const asked: unknown[] = Array.isArray(body?.document_ids) ? body.document_ids : body?.document_id ? [body.document_id] : [];
  if (!asked.length || !asked.every((id) => typeof id === 'string' && UUID.test(id))) return bad('document_id is required');
  const ids = [...new Set(asked as string[])];
  const password: unknown = body.password || undefined;
  if (password !== undefined && (typeof password !== 'string' || password.length < 8 || password.length > 100)) {
    return bad('Use a password of 8 to 100 characters.');
  }

  if (ids.length > 1) {
    const limits = await lockerLimitsFor(session.userId);
    if (limits.maxPackDocuments < 2) return bad('Pack links are available once you have a company with us.', 403);
    if (ids.length > limits.maxPackDocuments) return bad(`A pack can hold up to ${limits.maxPackDocuments} documents.`, 403);
  }

  const found = await db
    .select()
    .from(documents)
    .where(and(inArray(documents.id, ids), eq(documents.user_id, session.userId), eq(documents.status, 'active')));
  if (found.length !== ids.length) return bad('Not found', 404);

  const shareToken = randomBytes(24).toString('hex');
  const expiresAt = new Date(Date.now() + LINK_TTL_DAYS * 24 * 60 * 60 * 1000);

  const id = await db.transaction(async (tx) => {
    const [link] = await tx
      .insert(shareableLinks)
      .values({
        document_id: ids[0],
        pack_document_ids: ids.length > 1 ? ids : null,
        token: hashShareToken(shareToken),
        password_hash: typeof password === 'string' ? hashPassword(password) : null,
        expires_at: expiresAt,
        created_by: session.userId,
      })
      .returning({ id: shareableLinks.id });
    for (const document of found) {
      await recordAudit(tx, { userId: session.userId, name: session.email || null, role: session.role }, {
        action: 'document.shared',
        entityType: 'document',
        entityId: document.id,
        companyId: document.company_id,
        details: {
          fileName: document.file_name,
          expiresAt: expiresAt.toISOString(),
          linkId: link.id,
          packSize: ids.length,
          password: Boolean(password),
        },
      });
    }
    return link.id;
  });

  const origin = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3005';
  return NextResponse.json(
    { id, url: `${origin}/vault/shared/${shareToken}`, expires_at: expiresAt },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
