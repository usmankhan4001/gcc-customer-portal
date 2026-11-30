import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { db } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { sendUpdateEmail } from '@/lib/email';

/** Emails every active Super Admin and Operations account. Never throws. */
export async function emailOperations(subject: string, body: string, link: string): Promise<void> {
  try {
    const staff = await db
      .select({ email: users.email })
      .from(users)
      .where(and(inArray(users.role, ['super_admin', 'admin', 'operations']), eq(users.account_status, 'active'), isNotNull(users.email)));
    await Promise.all(staff.map((s) => sendUpdateEmail(s.email!, subject, body, link)));
  } catch (error) {
    console.error('[staff alert] could not email staff', subject, error);
  }
}

/**
 * Tell Super Admin and Operations that an order is waiting. The email names no client: the details stay in
 * the admin. A mail failure cannot change what the client is told; the dashboard still lists the order.
 */
export const alertScreeners = (jurisdiction: string) =>
  emailOperations(
    'Order needs a manual review',
    `A ${jurisdiction} order declared a restricted industry. Nothing was charged. Open the admin dashboard to review it and contact the client.`,
    '/admin/dashboard',
  );
