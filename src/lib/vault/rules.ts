/** Server-side rules of the document locker (spec 023). Pure, so they are tested without a database. */
import { createHash } from 'crypto';

export const MAX_FILE_SIZE = 25 * 1024 * 1024;

/** The stored form of a share token. The raw token exists only in the link given to the person who made it. */
export const hashShareToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** A date typed by the client, "YYYY-MM-DD". Empty clears it (null); anything else unusable is 'invalid'. */
export function parseExpiry(value: unknown): Date | null | 'invalid' {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) return 'invalid';
  const date = new Date(`${value}T00:00:00Z`);
  // The round trip rejects 2027-02-30, which Date would roll over into March.
  return !isNaN(date.getTime()) && date.toISOString().startsWith(value) ? date : 'invalid';
}

export interface LockerLimits {
  tier: 'free' | 'client';
  /** Active documents the client may have uploaded; null = no limit. */
  maxDocuments: number | null;
  /** Documents one share link may hold; below 2 = no pack links. */
  maxPackDocuments: number;
}

/**
 * Owner decisions, changeable by environment variable. `client` = has a paid company with us.
 * Defaults: free 10 documents and no packs; client unlimited documents and up to 20 per pack.
 */
export function lockerLimits(isClient: boolean, env: Record<string, string | undefined> = process.env): LockerLimits {
  const read = <T>(raw: string | undefined, fallback: T) => (raw && /^\d+$/.test(raw.trim()) ? Number(raw) : fallback);
  return isClient
    ? {
        tier: 'client',
        maxDocuments: read(env.LOCKER_CLIENT_MAX_DOCUMENTS, null),
        maxPackDocuments: read(env.LOCKER_PACK_MAX_DOCUMENTS, 20),
      }
    : { tier: 'free', maxDocuments: read(env.LOCKER_FREE_MAX_DOCUMENTS, 10), maxPackDocuments: 1 };
}
