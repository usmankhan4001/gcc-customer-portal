import { inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { documentAccessLog, shareableLinks } from '@/lib/db/schema';
import { hashShareToken } from './rules';

/** The link behind a token, and whether it may still be used. Null = no such link. */
export async function findShareLink(token: unknown, now = new Date()) {
  // Every token ever issued is 48 hex characters. A stored hash is 64, so it can never be used as a token.
  if (typeof token !== 'string' || !/^[0-9a-f]{48}$/.test(token)) return null;
  const [link] = await db
    .select()
    .from(shareableLinks)
    // The raw match serves links made before tokens were hashed; they all expire within 7 days of release.
    .where(inArray(shareableLinks.token, [hashShareToken(token), token]))
    .limit(1);
  if (!link) return null;
  const state = link.revoked ? ('revoked' as const) : link.expires_at <= now ? ('expired' as const) : ('ok' as const);
  return { link, state };
}

/** Records an attempt that got nothing: withdrawn or expired link, or wrong password. */
export async function logRefusedAccess(link: { document_id: string }) {
  await db.insert(documentAccessLog).values({ document_id: link.document_id, action: 'refused' });
}
