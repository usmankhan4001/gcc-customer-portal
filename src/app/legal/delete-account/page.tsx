import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Delete your account', robots: { index: false, follow: false } };

/**
 * Public page for Google Play's account-deletion link. The lists describe src/lib/account/delete.ts: change them
 * together. The retention wording is a draft until the owner decides what must legally be kept.
 */
export default function DeleteAccountInfoPage() {
  return (
    <main id="main-content" className="wrap" style={{ maxWidth: 720, padding: '32px 16px 96px', overflowWrap: 'anywhere' }}>
      <h1>Delete your GCC Startup account</h1>
      <p role="note" style={{ border: '2px dashed var(--danger, #b91c1c)', padding: 16, fontWeight: 700 }}>
        DRAFT: what is kept, why and for how long still needs the owner&apos;s approval.
      </p>

      <h2>How to delete it</h2>
      <ol>
        <li>Sign in to the portal or the app.</li>
        <li>Open Profile, then Delete account.</li>
        <li>Confirm. We may ask for your password or a WhatsApp code.</li>
      </ol>
      <p>
        <Link href="/profile/delete-account" className="btn btn-outline" style={{ minHeight: 44 }}>Delete my account</Link>
      </p>
      <p>
        If you cannot sign in, email <a href="mailto:support@gccstartup.com">support@gccstartup.com</a> from the address on your account.
      </p>

      <h2>What is deleted</h2>
      <ul>
        <li>Your name, contact details, password and sign-in sessions.</li>
        <li>All files in your vault, including identity documents, and any share links. This cannot be undone, so download what you need first.</li>
        <li>Notifications, saved items, tool answers and applications you started but never paid for.</li>
      </ul>

      <h2>What is kept</h2>
      <ul>
        <li>Records of paid or started orders and company registrations, such as amounts and dates, with your personal details removed. A registered company name stays.</li>
        <li>A record of what you accepted, and our internal audit history, which cannot be edited and can include your name or email address.</li>
        <li>Records held by services we use, such as the payment provider, under their own rules.</li>
      </ul>
      <p><mark>[Owner to complete: why each is kept and for how long]</mark></p>
    </main>
  );
}
