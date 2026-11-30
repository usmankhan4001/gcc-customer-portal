import { cookies } from 'next/headers';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { db } from '@/lib/db';
import { companies, tasks } from '@/lib/db/schema';
import { COMPANY_COOKIE, pickCompany } from './scope';

/**
 * A client's companies and the one selected: `?company=` first, then the remembered choice, then the newest.
 * `mine` leaves out unpaid drafts (status `lead`); `all` includes them. `pending` names imports not yet reviewed.
 */
export async function loadMyCompanies(userId: string, wanted?: string) {
  const all = await db.select().from(companies).where(eq(companies.user_id, userId)).orderBy(desc(companies.created_at));
  const mine = all.filter((c) => c.status !== 'lead');
  const selected = pickCompany(mine, wanted, (await cookies()).get(COMPANY_COOKIE)?.value);
  const open = await db
    .select({ title: tasks.title })
    .from(tasks)
    .where(and(eq(tasks.user_id, userId), eq(tasks.kind, 'import_review'), isNull(tasks.done_at)));
  return { all, mine, selected, pending: open.map((t) => t.title.replace(/^Review imported company: /, '')) };
}
