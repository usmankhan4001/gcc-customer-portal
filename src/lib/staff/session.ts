import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { verifyToken } from '@/lib/auth';
import { toStaffRole, type StaffRole } from './roles';

export interface StaffSession {
  userId: string;
  name: string | null;
  /** The role as stored (may be a legacy `admin` / `staff`); pass this to the permission helpers. */
  dbRole: string;
  role: StaffRole;
  /** Two-factor is required and this person has not set it up. Only returned with `allowUnenrolled`. */
  needsEnrolment: boolean;
}

/** On unless REQUIRE_STAFF_2FA=false, so a missing variable never silently turns the second factor off. */
export const staff2faRequired = () => process.env.REQUIRE_STAFF_2FA?.trim().toLowerCase() !== 'false';

/**
 * The signed-in staff member, or null. The role and the disabled flag are read from the database on every
 * call, not from the cookie, so disabling an account or changing a role takes effect immediately
 * ("offboarding disables the account the same day"). A session that began before the account was last
 * disabled stays dead after it is enabled again.
 *
 * With two-factor required, a session counts only if its code was checked. Someone who has not enrolled
 * gets null too, except where `allowUnenrolled` is passed (the admin shell, the security page and the
 * setup endpoint), which is how they enrol without being locked out.
 *
 * Route handlers under /api are not covered by the middleware, so each staff route calls this itself.
 */
export async function requireStaff({ allowUnenrolled = false } = {}): Promise<StaffSession | null> {
  const token = (await cookies()).get('gcc_session')?.value;
  if (!token) return null;
  const payload = await verifyToken(token);
  // No loginAt = not a staff session (a client promoted to staff, or a cookie issued before timeouts).
  if (!payload?.userId || !payload.loginAt) return null;

  const [user] = await db
    .select({
      id: users.id,
      name: users.full_name,
      role: users.role,
      status: users.account_status,
      disabledAt: users.disabled_at,
      totpEnabled: users.totp_enabled,
    })
    .from(users)
    .where(eq(users.id, payload.userId))
    .limit(1);
  if (!user || user.status !== 'active') return null;
  if (user.disabledAt && payload.loginAt * 1000 <= user.disabledAt.getTime()) return null;
  const role = toStaffRole(user.role);
  if (!role) return null;

  const required = staff2faRequired();
  if (required && user.totpEnabled && !payload.mfa) return null;
  const needsEnrolment = required && !user.totpEnabled;
  if (needsEnrolment && !allowUnenrolled) return null;
  return { userId: user.id, name: user.name, dbRole: user.role, role, needsEnrolment };
}

/** For admin pages: the staff member, or a redirect to sign-in or to two-factor setup. */
export async function requireStaffPage(path: string): Promise<StaffSession> {
  const staff = await requireStaff({ allowUnenrolled: true });
  if (!staff) redirect(`/staff/login?redirect=${encodeURIComponent(path)}`);
  if (staff.needsEnrolment) redirect('/admin/security');
  return staff;
}
