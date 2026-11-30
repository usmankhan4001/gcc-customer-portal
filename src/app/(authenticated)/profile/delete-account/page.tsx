import Link from 'next/link';
import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import BannerHeader from '@/components/portal/BannerHeader';
import DeleteAccountForm from '@/components/portal/DeleteAccountForm';
import { deletionMethod } from '@/lib/account/confirm';
import { db } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { getServerSession } from '@/lib/session';

export default async function DeleteAccountPage() {
  const session = await getServerSession();
  if (!session) redirect('/auth');
  const [user] = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);

  return (
    <div className="wrap admin-page pb-24">
      <BannerHeader title="Delete account" subtitle="This is permanent" />
      <div style={{ display: 'grid', gap: 'var(--space-3)', maxWidth: 720 }}>
        {user?.role === 'client' ? (
          <>
            <div className="card">
              <p style={{ marginTop: 0 }}>
                <strong>Download anything you need first.</strong> Every file in your vault, including identity documents,
                is deleted and cannot be recovered. You will not be able to sign in again, follow your applications or
                pay renewals with this account.
              </p>
              <p style={{ marginBottom: 0 }}>
                Some records are kept without your personal details. <Link href="/legal/delete-account">See what is deleted and kept</Link>.
              </p>
            </div>
            <DeleteAccountForm method={deletionMethod(user)} />
          </>
        ) : (
          <p className="card">Staff accounts cannot be deleted here. Ask a super admin.</p>
        )}
      </div>
    </div>
  );
}
