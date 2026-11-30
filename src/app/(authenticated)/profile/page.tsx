import Link from 'next/link';
import { eq } from 'drizzle-orm';
import { Bell } from '@phosphor-icons/react/dist/ssr';
import AlertPreferences from '@/components/portal/AlertPreferences';
import AppDevices from '@/components/portal/AppDevices';
import BannerHeader from '@/components/portal/BannerHeader';
import LogoutButton from '@/components/portal/LogoutButton';
import PushNotificationToggle from '@/components/portal/PushNotificationToggle';
import { getServerSession } from '@/lib/session';
import { db } from '@/lib/db';
import { users } from '@/lib/db/schema';

function initials(name: string | null, fallback: string): string {
  if (!name) return fallback.slice(0, 2).toUpperCase();
  const parts = name.trim().split(/\s+/);
  return (parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '');
}

const linkStyle = { display: 'inline-flex', alignItems: 'center', minHeight: 44 };

export default async function Profile() {
  const session = await getServerSession();
  const [user] = session
    ? await db.select().from(users).where(eq(users.id, session.userId)).limit(1)
    : [];

  const displayName = user?.full_name || 'Complete your profile';
  // `temp_` values are placeholders for accounts that gave no number.
  const displayPhone = user?.whatsapp_number && !user.whatsapp_number.startsWith('temp_') ? user.whatsapp_number : '';
  const details = [
    ['Name', user?.full_name],
    ['Email', user?.email],
    ['WhatsApp', displayPhone],
    ['Country of residence', user?.country_of_residence],
  ] as const;

  return (
    <div className="wrap admin-page">
      <BannerHeader title="Profile" subtitle="Manage your account settings" />

      <div style={{ display: 'grid', gap: 'var(--space-3)', maxWidth: 720 }}>
        <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-4)' }}>
          <div
            aria-hidden="true"
            style={{
              width: 56, height: 56, borderRadius: '50%', flexShrink: 0,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'var(--navy)', color: 'var(--white)', fontSize: 20, fontWeight: 700,
            }}
          >
            {initials(user?.full_name ?? null, displayPhone || 'GC')}
          </div>
          <div>
            <h2 style={{ margin: 0, fontSize: 18 }}>{displayName}</h2>
            <p style={{ margin: 0, fontSize: 14 }}>{displayPhone}</p>
          </div>
        </div>

        <section className="card" aria-labelledby="details-head">
          <h2 id="details-head" style={{ margin: '0 0 var(--space-3)', fontSize: 18 }}>Personal information</h2>
          <dl style={{ margin: 0, display: 'grid', gap: 'var(--space-3)' }}>
            {details.map(([label, value]) => (
              <div key={label}>
                <dt style={{ fontSize: 13, color: 'var(--text-tertiary)' }}>{label}</dt>
                <dd style={{ margin: 0, fontWeight: 600, overflowWrap: 'anywhere' }}>{value || 'Not added'}</dd>
              </div>
            ))}
          </dl>
          <p style={{ margin: 'var(--space-3) 0 0', fontSize: 14 }}>
            To change these, <Link href="/support" className="inline-flex min-h-11 items-center font-semibold underline">contact support</Link>.
          </p>
        </section>

        <div className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 'var(--space-4)' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-4)' }}>
            <Bell size={20} weight="duotone" style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
            <span>
              <strong style={{ display: 'block' }}>Push notifications</strong>
              <span className="admin-form-note" style={{ margin: 0 }}>Browser/PWA alerts, alongside WhatsApp and email</span>
            </span>
          </span>
          <PushNotificationToggle />
        </div>

        {user && <AlertPreferences email={user.email_alerts_enabled} whatsapp={user.whatsapp_alerts_enabled} />}

        <AppDevices />

        <LogoutButton />

        <p style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-4)', margin: 0 }}>
          <Link href="/legal/privacy" style={linkStyle}>Privacy policy</Link>
          <Link href="/profile/delete-account" style={linkStyle}>Delete account</Link>
        </p>
      </div>
    </div>
  );
}
