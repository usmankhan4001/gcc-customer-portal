import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { db } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { sendUpdateEmail } from '@/lib/email';

/**
 * Tell Super Admin and Operations that an order is waiting. The email names no client: the details stay in
 * the admin. Never throws, so a mail failure cannot change what the client is told; the dashboard still
 * lists the order.
 */
export async function alertScreeners(jurisdiction: string): Promise<void> {
  try {
    const staff = await db
      .select({ email: users.email })
      .from(users)
      .where(and(inArray(users.role, ['super_admin', 'admin', 'operations']), eq(users.account_status, 'active'), isNotNull(users.email)));
    await Promise.all(
      staff.map((s) =>
        sendUpdateEmail(
          s.email!,
          'Order needs a manual review',
          `A ${jurisdiction} order declared a restricted industry. Nothing was charged. Open the admin dashboard to review it and contact the client.`,
          '/admin/dashboard',
        ),
      ),
    );
  } catch (error) {
    console.error('[orders] could not alert staff about a restricted order', error);
  }
}
