import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Privacy policy (draft)', robots: { index: false, follow: false } };

const TODO = ({ children }: { children: string }) => <mark>[Owner to complete: {children}]</mark>;

/**
 * DRAFT, not legal advice. The factual parts describe what this code collects and which services it calls: keep them
 * in step with the code. Everything legal is left to the owner. Google Play needs the final version at this address.
 */
export default function PrivacyPolicyPage() {
  return (
    <main id="main-content" className="wrap" style={{ maxWidth: 720, padding: '32px 16px 96px', overflowWrap: 'anywhere' }}>
      <h1>Privacy policy</h1>
      <p role="note" style={{ border: '2px dashed var(--danger, #b91c1c)', padding: 16, fontWeight: 700 }}>
        DRAFT: not yet reviewed or approved. It is not a published policy and creates no commitment.
      </p>

      <h2>Who is responsible for your data</h2>
      <p><TODO>legal entity name, registered address and privacy contact</TODO></p>

      <h2>What we collect</h2>
      <ul>
        <li>Account details: name, email address, WhatsApp number and country of residence.</li>
        <li>Your application: company name choices, business activity, revenue estimate and progress.</li>
        <li>Documents you upload, which can include identity documents such as a passport and proof of address.</li>
        <li>Orders and renewals: what was bought, amounts and payment status. Card details are entered with Stripe, not stored by us.</li>
        <li>Answers you give in our free tools, and the contact details you leave with them.</li>
        <li>Records of what you accepted, with the date, IP address and browser.</li>
        <li>Usage information about how the portal and app are used.</li>
        <li>If you turn on notifications: an identifier for your browser or phone.</li>
      </ul>

      <h2>Why we use it</h2>
      <p><TODO>purposes and the legal basis for each</TODO></p>

      <h2>Services that process data for us</h2>
      <ul>
        <li>Stripe: payments.</li>
        <li>Cloudflare R2: storage of uploaded files.</li>
        <li>Resend: email.</li>
        <li>Meta (WhatsApp Business Platform): sign-in codes and updates.</li>
        <li>PostHog: usage analytics.</li>
        <li>Google (Firebase Cloud Messaging) and browser push services: notifications.</li>
      </ul>
      <p><TODO>hosting provider, banks, registries and partners that receive application data, and transfers between countries</TODO></p>

      <h2>How long we keep it</h2>
      <p><TODO>retention period for each kind of record, including identity documents, orders and invoices</TODO></p>

      <h2>Deleting your account</h2>
      <p>
        You can delete your account in the portal and the app. See <Link href="/legal/delete-account">how account deletion works</Link>.
      </p>

      <h2>Your rights and how to contact us</h2>
      <p>
        Email <a href="mailto:support@gccstartup.com">support@gccstartup.com</a>. <TODO>rights, response times and the supervisory authority</TODO>
      </p>
    </main>
  );
}
