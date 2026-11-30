import Link from 'next/link';
import { CheckCircle, Clock, Wallet } from '@phosphor-icons/react/dist/ssr';
import { notFound } from 'next/navigation';
import BannerHeader from '@/components/portal/BannerHeader';
import CountryFlag from '@/components/ui/CountryFlag';
import { getJurisdiction } from '@/lib/jurisdictions';
import { loadPublicCatalog } from '@/lib/catalog/load';
import { catalogHeadline } from '@/lib/catalog/quote';

export const dynamic = 'force-dynamic';

export default async function JurisdictionDetails({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = getJurisdiction(id);
  if (!data) notFound();
  const { packages } = await loadPublicCatalog(id);
  const { from, timeline } = catalogHeadline(packages);

  return (
    <div className="wrap admin-page">
      <BannerHeader title="Jurisdiction details" />

      <div className="card" style={{ display: 'grid', gap: 'var(--space-4)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-4)' }}>
          <CountryFlag country={data.flagCode} size="xl" />
          <div style={{ display: 'grid', gap: 'var(--space-2)', justifyItems: 'start' }}>
            <h2 style={{ margin: 0, fontSize: 22 }}>{data.name}</h2>
            <span className="badge badge-accent" style={{ whiteSpace: 'normal' }}>{data.tax}</span>
          </div>
        </div>
        <p style={{ margin: 0 }}>{data.description}</p>
      </div>

      {(from || timeline) && (
        <>
          <div className="admin-section-head" style={{ marginTop: 'var(--space-6)' }}>
            <h2>Fast facts</h2>
          </div>
          <div className="admin-metrics-grid">
            {from && (
              <div className="card">
                <Wallet size={20} weight="duotone" style={{ color: 'var(--text-tertiary)' }} />
                <p className="admin-form-note">Packages from</p>
                <strong style={{ fontSize: 18 }}>{from}</strong>
              </div>
            )}
            {timeline && (
              <div className="card">
                <Clock size={20} weight="duotone" style={{ color: 'var(--text-tertiary)' }} />
                <p className="admin-form-note">Timeline</p>
                <strong style={{ fontSize: 18 }}>{timeline}</strong>
                <p className="admin-form-note">Indicative. Depends on your documents, identity checks and the registry.</p>
              </div>
            )}
          </div>
        </>
      )}

      <div className="admin-section-head" style={{ marginTop: 'var(--space-6)' }}>
        <h2>What&apos;s included</h2>
      </div>
      <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
        {data.features.map((feature: string, idx: number) => (
          <div
            key={idx}
            className="card"
            style={{ display: 'flex', alignItems: 'flex-start', gap: 'var(--space-3)', padding: 'var(--space-4)' }}
          >
            <CheckCircle size={18} weight="duotone" style={{ color: 'var(--green-dk)', flexShrink: 0, marginTop: 2 }} />
            <span>{feature}</span>
          </div>
        ))}
      </div>

      {packages.length === 0 && (
        <p role="status" style={{ margin: 'var(--space-6) 0 0' }}>Online ordering for {data.name} is not open yet.</p>
      )}
      {/* On phones this pins above the tab bar; on desktop it sits after the list. */}
      <div className="admin-pin-group">
        <Link href={packages.length ? `/start/${id}` : '/support'} className="btn btn-primary mt-6 max-lg:mt-0">
          {packages.length ? 'See packages and start' : 'Ask our team'}
        </Link>
      </div>
    </div>
  );
}
