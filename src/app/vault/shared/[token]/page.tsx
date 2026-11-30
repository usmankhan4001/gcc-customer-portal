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
    <main className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-md shadow-sm border border-gray-200 p-6 text-center max-w-sm w-full">
        <FileText size={40} weight="duotone" className="text-primary mx-auto mb-3" aria-hidden="true" />
        <h1 className="text-lg font-bold text-gray-900 mb-1">{count > 1 ? `${count} shared documents` : 'A shared document'}</h1>
        <p className="text-sm text-gray-500 mb-6">Shared securely via GCCStartup Vault.</p>
        <SharedFiles token={token} needsPassword={Boolean(found.link.password_hash)} />
      </div>
    </main>
  );
}
