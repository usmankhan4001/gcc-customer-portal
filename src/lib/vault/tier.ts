import { and, eq, ne, notInArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { companies } from '@/lib/db/schema';
import { lockerLimits } from './rules';

/** The locker limits of one signed-in user, decided from the database, never from the request. */
export async function lockerLimitsFor(userId: string, exec: Pick<typeof db, 'select'> = db) {
  const [paid] = await exec
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.user_id, userId), ne(companies.status, 'lead'), notInArray(companies.stage, ['cancelled', 'refunded'])))
    .limit(1);
  return lockerLimits(Boolean(paid));
}
