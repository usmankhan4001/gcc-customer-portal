import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { FileText } from '@phosphor-icons/react/dist/ssr';
import SharedFiles from '@/components/portal/SharedFiles';
import { findShareLink, logRefusedAccess } from '@/lib/vault/share';

export const dynamic = 'force-dynamic';
// The token is in the address: keep it out of search engines and referrer headers.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function SharedDocumentPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  const found = await findShareLink(token);
  if (!found || found.state !== 'ok') {
    if (found) await logRefusedAccess(found.link);
    notFound();
  }
  const count = found.link.pack_document_ids?.length ?? 1;

  // Nothing about the files is rendered here: names and download links come only after the visitor asks,
  // so link previews do not count as views and a password is checked before anything is shown.
  return (
    <main id="main-content" className="wrap" style={{ maxWidth: 440, padding: '48px 16px' }}>
      <div className="card" style={{ display: 'grid', justifyItems: 'center', gap: 'var(--space-3)', textAlign: 'center' }}>
        <FileText size={40} weight="duotone" style={{ color: 'var(--accent)' }} aria-hidden="true" />
        <h1 style={{ margin: 0, fontSize: 18 }}>{count > 1 ? `${count} shared documents` : 'A shared document'}</h1>
        <p style={{ margin: 0, fontSize: 14, color: 'var(--text-secondary)' }}>Shared securely via GCCStartup Vault.</p>
        <div style={{ justifySelf: 'stretch' }}>
          <SharedFiles token={token} needsPassword={Boolean(found.link.password_hash)} />
        </div>
      </div>
    </main>
  );
}
