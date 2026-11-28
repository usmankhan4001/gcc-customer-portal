import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/staff/session';
import { ROLE_LABEL } from '@/lib/staff/roles';
import { AdminLayoutShell } from './AdminLayoutShell';

// The middleware lets any signed-in staff role reach /admin. This checks the account itself against the
// database on every page: still active, still staff, and what role it has now. Disabling an account
// therefore locks that person out of the next page they open, not when their cookie expires.
export const dynamic = 'force-dynamic';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // Unenrolled staff get the shell so they can reach the security page; every other page sends them there.
  const staff = await requireStaff({ allowUnenrolled: true });
  if (!staff) redirect('/staff/login?redirect=/admin');
  return (
    <AdminLayoutShell dbRole={staff.dbRole} person={{ name: staff.name ?? 'Staff', roleLabel: ROLE_LABEL[staff.role] }}>
      {children}
    </AdminLayoutShell>
  );
}
