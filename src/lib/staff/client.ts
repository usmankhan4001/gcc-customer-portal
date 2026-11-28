import { eq } from 'drizzle-orm';
import type { db } from '@/lib/db';
import { companies, users } from '@/lib/db/schema';
import { canOnClient, type Capability } from './roles';
import type { StaffSession } from './session';

type Executor = Pick<typeof db, 'select'>;

/**
 * The company a staff member is about to act on, checked: it exists, they may do this to it (a VA: assigned
 * clients only), it is a paid application and its client can still be reached.
 */
export async function clientCompany(exec: Executor, staff: StaffSession, id: string, capability: Capability) {
  const [row] = await exec
    .select({ company: companies, accountStatus: users.account_status })
    .from(companies)
    .innerJoin(users, eq(companies.user_id, users.id))
    .where(eq(companies.id, id))
    .limit(1);
  // Not found and not yours look the same.
  if (!row || row.company.status === 'lead' || !canOnClient(staff.dbRole, capability, staff.userId, row.company.assigned_to)) {
    return { ok: false as const, status: 404 as const, error: 'Not found' };
  }
  if (row.accountStatus !== 'active') return { ok: false as const, status: 409 as const, error: "This client's account is disabled." };
  return { ok: true as const, company: row.company };
}
