import ImportCompanyForm from '@/components/portal/ImportCompanyForm';
import { loadMyCompanies } from '@/lib/companies/load';
import { getServerSession } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function ImportCompanyPage() {
  const session = await getServerSession();
  const mine = session ? (await loadMyCompanies(session.userId)).mine : [];

  return (
    <div className="wrap admin-page" style={{ maxWidth: 720 }}>
      <h1 style={{ marginBottom: 8 }}>Bring your company</h1>
      <p style={{ margin: '0 0 24px', color: 'var(--text-secondary)' }}>
        Already have a company? Tell us about it. Our team checks the details before it is added to your account.
      </p>
      <ImportCompanyForm hasCompanies={mine.length > 0} />
    </div>
  );
}
