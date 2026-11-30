'use client';

import { useEffect } from 'react';
import { isNativeApp } from '@/lib/browser-push';

const REPORTED_KEY = 'gcc_install_reported';

/** Tells the server the web app was installed. Repeated on later visits until it is recorded against an account. */
async function reportInstall() {
  try {
    if (localStorage.getItem(REPORTED_KEY)) return;
    const res = await fetch('/api/v1/app/installed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform: 'web' }),
    });
    if (res.ok && (await res.json()).recorded) localStorage.setItem(REPORTED_KEY, '1');
  } catch {
    // storage blocked or offline: try again next visit
  }
}

/** Registers /sw.js (production builds only, so it never caches a dev server) and reports installs. */
export default function ServiceWorkerRegistration() {
  useEffect(() => {
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js', { updateViaCache: 'none' })
        .catch((error) => console.warn('Service worker registration failed', error));
    }
    if (isNativeApp()) return; // the app reports itself when it registers for push or signs in
    if (window.matchMedia?.('(display-mode: standalone)').matches) void reportInstall();
    window.addEventListener('appinstalled', reportInstall);
    return () => window.removeEventListener('appinstalled', reportInstall);
  }, []);

  return null;
}
