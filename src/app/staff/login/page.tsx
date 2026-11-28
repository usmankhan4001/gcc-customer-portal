'use client';

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { safeRedirectPath } from '@/lib/safe-redirect';

/** The staff sign-in. Same user directory as the client sign-in; client accounts are refused. */
function StaffLogin() {
  const router = useRouter();
  const redirectTo = safeRedirectPath(useSearchParams().get('redirect'), '');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ portal: 'staff', identifier, password, code: code || undefined }),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok || !data?.home) return setError(data?.error ?? 'Could not sign in. Please try again.');
    const back = data.home !== '/admin/security' && redirectTo.startsWith('/admin');
    router.push(back ? redirectTo : data.home);
    router.refresh();
  }

  return (
    <main id="main-content" className="admin-page admin-page-narrow" style={{ margin: '0 auto', padding: '48px 16px', maxWidth: 440 }}>
      <form className="card admin-form-stack" onSubmit={submit}>
        <h1>Staff sign in</h1>
        {error && <p className="admin-text-error" role="alert">{error}</p>}
        <label className="field">
          <span>Work email or phone number</span>
          <input type="text" autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        <label className="field">
          <span>6-digit authenticator code (leave empty if you have not set it up yet)</span>
          <input type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
        </label>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Signing in...' : 'Sign in'}</button>
      </form>
    </main>
  );
}

export default function StaffLoginPage() {
  return (
    <Suspense fallback={null}>
      <StaffLogin />
    </Suspense>
  );
}
