import { redirect } from 'next/navigation';
import { requireStaffPage } from '@/lib/staff/session';
import { can } from '@/lib/staff/roles';

export const dynamic = 'force-dynamic';

export default async function LeadsLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaffPage('/admin/leads');
  if (!can(staff.dbRole, 'reports.view')) redirect('/admin/dashboard');
  return children;
}
