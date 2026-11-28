import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Engagement agreement (placeholder)', robots: { index: false, follow: false } };

/**
 * PLACEHOLDER. No legal terms are written here on purpose. The owner supplies the agreement, either by replacing
 * this page or by setting ENGAGEMENT_AGREEMENT_URL, and then bumps TERMS_VERSION in src/lib/catalog/order.ts.
 */
export default function EngagementAgreementPage() {
  return (
    <main id="main-content" className="wrap" style={{ maxWidth: 720, padding: '32px 16px 96px' }}>
      <h1>Engagement agreement</h1>
      <p role="note" style={{ border: '2px dashed var(--danger, #b91c1c)', padding: 16, fontWeight: 700 }}>
        PLACEHOLDER: the engagement agreement text has not been supplied yet. This page contains no terms.
      </p>
    </main>
  );
}
