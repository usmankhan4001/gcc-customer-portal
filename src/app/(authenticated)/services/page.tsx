import Link from 'next/link';
import { eq } from 'drizzle-orm';
import BannerHeader from '@/components/portal/BannerHeader';
import CountryFlag from '@/components/ui/CountryFlag';
import { JURISDICTIONS } from '@/lib/jurisdictions';
import { catalogHeadline } from '@/lib/catalog/quote';
import { db } from '@/lib/db';
import { catalogPackages } from '@/lib/db/schema';

export const dynamic = 'force-dynamic';

export default async function ServicesCatalog() {
  const packages = await db.select().from(catalogPackages).where(eq(catalogPackages.active, true));
  const countries = JURISDICTIONS.map((j) => ({ ...j, from: catalogHeadline(packages.filter((p) => p.jurisdiction === j.id)).from }));

  return (
    <div className="wrap admin-page">
      <BannerHeader title="Company registration" subtitle="Choose a jurisdiction to see what is included and start your incorporation." />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 'var(--space-4)' }}>
        {countries.map((j) => (
          <Link
            key={j.id}
            href={`/services/${j.id}`}
            className="card"
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 'var(--space-3)',
              padding: 'var(--space-5) var(--space-4)',
              textAlign: 'center',
              textDecoration: 'none',
              color: 'var(--text)',
              minHeight: 44,
            }}
          >
            <CountryFlag country={j.flagCode} size="md" />
            <span style={{ fontWeight: 700, fontSize: 15, lineHeight: 1.3 }}>{j.name}</span>
            {j.from && <span style={{ fontSize: 13, color: 'var(--text-tertiary)' }}>From {j.from}</span>}
          </Link>
        ))}
      </div>
    </div>
  );
}
