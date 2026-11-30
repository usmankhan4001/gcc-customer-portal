import { and, desc, eq, gt, inArray, ne } from 'drizzle-orm';
import BannerHeader from '@/components/portal/BannerHeader';
import VaultUploader from '@/components/portal/VaultUploader';
import DocumentLocker, { DownloadAction } from '@/components/portal/DocumentLocker';
import ShareLinks from '@/components/portal/ShareLinks';
import { lockerLimitsFor } from '@/lib/vault/tier';
import { finishedFolders } from '@/lib/vault/finished';
import { formatDate } from '@/lib/staff/ui';
import { getServerSession } from '@/lib/session';
import { db } from '@/lib/db';
import { companies, documents, shareableLinks } from '@/lib/db/schema';

export default async function Vault() {
  const session = await getServerSession();

  // 1. Fetch active company documents
  const rows = session
    ? await db
        .select()
        .from(documents)
        .where(and(eq(documents.user_id, session.userId), eq(documents.status, 'active')))
        .orderBy(desc(documents.created_at))
    : [];

  // 2. Fetch user's company profile for jurisdiction and KYC status
  const [company] = session
    ? await db
        .select()
        .from(companies)
        .where(and(eq(companies.user_id, session.userId), ne(companies.status, 'lead')))
        .orderBy(desc(companies.created_at))
        .limit(1)
    : [];

  // 3. Share links that still work, so they can be withdrawn
  const links = session
    ? await db
        .select()
        .from(shareableLinks)
        .where(and(eq(shareableLinks.created_by, session.userId), eq(shareableLinks.revoked, false), gt(shareableLinks.expires_at, new Date())))
        .orderBy(desc(shareableLinks.created_at))
    : [];
  const linkedIds = links.flatMap((l) => l.pack_document_ids ?? [l.document_id]);
  // Not `rows`: a link may point at a file that has since been replaced.
  const linked = linkedIds.length
    ? await db.select({ id: documents.id, name: documents.file_name }).from(documents).where(inArray(documents.id, linkedIds))
    : [];
  const activeLinks = links.map((l) => ({
    id: l.id,
    title: (l.pack_document_ids ?? [l.document_id]).map((id) => linked.find((d) => d.id === id)?.name ?? 'Document').join(', '),
    detail: `Expires ${formatDate(l.expires_at)} · opened ${l.access_count} ${l.access_count === 1 ? 'time' : 'times'}${l.password_hash ? ' · password protected' : ''}`,
  }));
  const maxPack = session ? (await lockerLimitsFor(session.userId)).maxPackDocuments : 1;

  const finished = finishedFolders(rows);
  const kycCompleted = company?.official_kyc_completed ?? false;
  const kycRef = company?.official_kyc_reference;

  return (
    <div style={{ paddingBottom: 'var(--space-8)' }}>
      <BannerHeader
        title="Document vault"
        subtitle="Encrypted corporate repository and KYC verification."
      />

      <div className="wrap" style={{ display: 'grid', gap: 'var(--space-4)' }}>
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
                <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                  {folder.documents.map((doc) => (
                    <li key={doc.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-2)', padding: 'var(--space-2) 0' }}>
                      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                        {doc.file_name}
                        <span style={{ display: 'block', fontSize: 13, color: 'var(--text-secondary)' }}>{formatDate(doc.created_at)}</span>
                      </span>
                      <DownloadAction documentId={doc.id} name={doc.file_name} />
                    </li>
                  ))}
                </ul>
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
              <span className={`badge ${kycCompleted ? 'badge-success' : 'badge-accent'}`}>
                {kycCompleted ? 'KYC verified' : 'KYC under review'}
              </span>
            </div>
            <p style={{ margin: 'var(--space-2) 0 0', fontSize: 14, color: 'var(--text-secondary)' }}>
              {kycCompleted
                ? `Official identity verification complete${kycRef ? ` (Ref: ${kycRef})` : ''}. All entity files archived.`
                : 'Submit identification, proof of address, or incorporation filings for compliance certification.'}
            </p>
          </div>
          <VaultUploader />
        </section>

        <DocumentLocker
          documents={rows}
          jurisdiction={company?.jurisdiction ?? 'uae'}
          companyName={company?.company_name}
          maxPack={maxPack}
        />

        <ShareLinks links={activeLinks} />
      </div>
    </div>
  );
}
