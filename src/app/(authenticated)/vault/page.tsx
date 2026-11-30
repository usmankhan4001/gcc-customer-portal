import { and, desc, eq } from 'drizzle-orm';
import BannerHeader from '@/components/portal/BannerHeader';
import VaultUploader from '@/components/portal/VaultUploader';
import DocumentLocker, { DownloadAction } from '@/components/portal/DocumentLocker';
import { finishedFolders } from '@/lib/vault/finished';
import { formatDate } from '@/lib/staff/ui';
import { shownStatus } from '@/lib/staff/stages';
import { getServerSession } from '@/lib/session';
import { db } from '@/lib/db';
import { documents, type Document } from '@/lib/db/schema';
import CompanySwitcher from '@/components/portal/CompanySwitcher';
import DocumentChecklist from '@/components/portal/DocumentChecklist';
import { loadChecklist } from '@/lib/catalog/load-checklist';
import { loadMyCompanies } from '@/lib/companies/load';
import { documentInScope, isUnlinked } from '@/lib/companies/scope';

function FileList({ docs }: { docs: Document[] }) {
  return (
    <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {docs.map((doc) => (
        <li key={doc.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-2)', padding: 'var(--space-2) 0' }}>
          <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            {doc.file_name}
            <span style={{ display: 'block', fontSize: 13, color: 'var(--text-secondary)' }}>{formatDate(doc.created_at)}</span>
          </span>
          <DownloadAction documentId={doc.id} name={doc.file_name} />
        </li>
      ))}
    </ul>
  );
}

export default async function Vault({ searchParams }: { searchParams: Promise<{ company?: string }> }) {
  const wanted = (await searchParams).company;
  const session = await getServerSession();

  const { mine, selected: company, pending } = session
    ? await loadMyCompanies(session.userId, wanted)
    : { mine: [], selected: undefined, pending: [] };
  const companyIds = mine.map((c) => c.id);

  const all = session
    ? await db
        .select()
        .from(documents)
        .where(and(eq(documents.user_id, session.userId), eq(documents.status, 'active')))
        .orderBy(desc(documents.created_at))
    : [];
  const rows = all.filter((d) => documentInScope(d, company?.id, companyIds));
  const unlinked = companyIds.length > 1 ? all.filter((d) => isUnlinked(d, companyIds)) : [];

  // The upload API files a general upload under the newest company, so it is only offered when that is the one shown.
  // For an older company the client uploads against its requested documents, which carry the company.
  const generalUpload = !company || company.id === mine[0].id;
  const checklist = company && !generalUpload ? await loadChecklist(db, company) : [];

  const finished = finishedFolders(rows);
  const kycCompleted = company?.official_kyc_completed ?? false;
  const kycRef = company?.official_kyc_reference;

  return (
    <div style={{ paddingBottom: 'var(--space-8)' }}>
      <BannerHeader
        title="Document vault"
        subtitle="Encrypted corporate repository and KYC verification."
      />

      <div className="wrap" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 'var(--space-4)' }}>
        <CompanySwitcher companies={mine.map((c) => ({ id: c.id, name: c.company_name }))} selectedId={company?.id} pending={pending} />

        <section className="card" aria-labelledby="finished-heading">
          <h2 id="finished-heading" style={{ margin: 0, fontSize: 18 }}>
            Finished documents
          </h2>
          {finished.length === 0 ? (
            <p style={{ margin: 'var(--space-2) 0 0', fontSize: 14, color: 'var(--text-secondary)' }}>
              Your registration documents will appear here when they are ready.
            </p>
          ) : (
            finished.map((folder) => (
              <div key={folder.name} style={{ marginTop: 'var(--space-4)' }}>
                <h3 style={{ margin: 0, fontSize: 15 }}>{folder.name}</h3>
                <FileList docs={folder.documents} />
              </div>
            ))
          )}
        </section>

        <section className="card" aria-labelledby="kyc-heading" style={{ display: 'grid', gap: 'var(--space-4)' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
              <h2 id="kyc-heading" style={{ margin: 0, fontSize: 18 }}>
                KYC verification and document intake
              </h2>
              {company && (
                <span className={`badge ${kycCompleted ? 'badge-success' : 'badge-neutral'}`}>
                  {kycCompleted ? 'KYC verified' : 'KYC not verified yet'}
                </span>
              )}
            </div>
            <p style={{ margin: 'var(--space-2) 0 0', fontSize: 14, color: 'var(--text-secondary)' }}>
              {kycCompleted
                ? `Official identity verification complete${kycRef ? ` (Ref: ${kycRef})` : ''}.`
                : 'Upload identification, proof of address or incorporation filings.'}
            </p>
          </div>
          {generalUpload ? (
            <VaultUploader />
          ) : (
            <div>
              {checklist.length > 0 && <DocumentChecklist companyId={company!.id} items={checklist} />}
              <p style={{ margin: 'var(--space-2) 0 0', fontSize: 14, color: 'var(--text-secondary)' }}>
                {checklist.length === 0 && `No documents are requested for ${company!.company_name} right now. `}
                To send any other file for this company, contact <a href="/support" style={{ textDecoration: 'underline' }}>support</a>.
              </p>
            </div>
          )}
        </section>

        <DocumentLocker
          documents={rows}
          jurisdiction={company?.jurisdiction ?? 'uae'}
          companyName={company?.company_name}
          expectEssentials={!!company && shownStatus(company) === 'active'}
        />

        {unlinked.length > 0 && (
          <section className="card" aria-labelledby="unlinked-heading">
            <h2 id="unlinked-heading" style={{ margin: 0, fontSize: 18 }}>
              Not linked to a company
            </h2>
            <FileList docs={unlinked} />
          </section>
        )}
      </div>
    </div>
  );
}
