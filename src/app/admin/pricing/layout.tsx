import { redirect } from 'next/navigation';
import { requireStaffPage } from '@/lib/staff/session';
import { can } from '@/lib/staff/roles';

export const dynamic = 'force-dynamic';

export default async function PricingLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaffPage('/admin/pricing');
  if (!can(staff.dbRole, 'prices.edit')) redirect('/admin/dashboard');
  return children;
}
