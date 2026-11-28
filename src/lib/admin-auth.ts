import { requireStaff, type StaffSession } from '@/lib/staff/session';

/**
 * Verifies the caller is an active Super Admin (legacy `admin` counts). Route handlers under /api/** aren't
 * covered by src/middleware.ts (it treats /api/ as a public path), so every admin-only API route needs to
 * check this itself. It goes through requireStaff, so a disabled account, a stale role in the cookie, an
 * idle session or a missing second factor is refused here too.
 */
export async function requireAdmin(): Promise<StaffSession | null> {
  const staff = await requireStaff();
  return staff?.role === 'super_admin' ? staff : null;
}
