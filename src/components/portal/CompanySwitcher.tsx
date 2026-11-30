'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Plus } from '@phosphor-icons/react';
import { COMPANY_COOKIE } from '@/lib/companies/scope';

const remember = (id: string) => {
  document.cookie = `${COMPANY_COOKIE}=${encodeURIComponent(id)}; path=/; max-age=31536000; samesite=lax`;
};

interface Props {
  companies: { id: string; name: string }[];
  selectedId?: string;
  pending: string[];
}

/** "My companies": picks which company the page shows, and offers to bring in an existing one. */
export default function CompanySwitcher({ companies, selectedId, pending }: Props) {
  const router = useRouter();
  const pathname = usePathname();

  // A message link (?company=) also changes the choice the other pages remember.
  useEffect(() => {
    if (selectedId) remember(selectedId);
  }, [selectedId]);

  // With no company and nothing pending, the page's own empty state offers the way in.
  if (companies.length === 0 && pending.length === 0) return null;

  return (
    <section aria-label="My companies" style={{ display: 'grid', justifyItems: 'start', gap: 8 }}>
      {companies.length > 0 && (
        <div className="field" style={{ margin: 0, justifySelf: 'stretch' }}>
          <label htmlFor="company-switch">My companies</label>
          <select
            id="company-switch"
            value={selectedId}
            onChange={(e) => {
              remember(e.target.value);
              router.push(`${pathname}?company=${e.target.value}`);
            }}
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
      )}
      {pending.length > 0 && (
        <p role="status" style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 14 }}>
          Under review by our team: {pending.join(', ')}.
        </p>
      )}
      {companies.length > 0 && (
        <Link href="/dashboard/import-company" className="btn btn-outline">
          <Plus aria-hidden="true" />
          Bring your company
        </Link>
      )}
    </section>
  );
}
