'use client';

import { useEffect, useState } from 'react';
import { isNativeApp } from '@/lib/browser-push';

function urlBase64ToUint8Array(base64String: string): BufferSource {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map((c) => c.charCodeAt(0))).buffer as BufferSource;
}

export default function PushNotificationToggle() {
  const [subscribed, setSubscribed] = useState(false);
  const [supported, setSupported] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || isNativeApp()) return;
    setSupported(true);
    // getRegistration, not ready: ready never settles when nothing is registered yet.
    navigator.serviceWorker
      .getRegistration()
      .then(async (registration) => setSubscribed(!!(await registration?.pushManager.getSubscription())))
      .catch(() => {});
  }, []);

  const handleToggle = async () => {
    const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    if (!publicKey) {
      setMessage('Push notifications are not set up yet.');
      return;
    }

    setLoading(true);
    setMessage('');
    try {
      await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
      const registration = await navigator.serviceWorker.ready;

      if (subscribed) {
        const sub = await registration.pushManager.getSubscription();
        if (sub) {
          await fetch('/api/push/unsubscribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ endpoint: sub.endpoint }),
          });
          await sub.unsubscribe();
        }
        setSubscribed(false);
      } else {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') {
          setMessage('Notifications are blocked. Allow them for this site in your browser settings.');
          return;
        }

        const sub = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        });

        const res = await fetch('/api/push/subscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(sub.toJSON()),
        });
        if (!res.ok) {
          await sub.unsubscribe();
          throw new Error(`subscribe failed: ${res.status}`);
        }
        setSubscribed(true);
      }
    } catch (error) {
      console.warn('Push toggle failed', error);
      setMessage('Could not change push notifications. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  if (!supported) return null;

  return (
    <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', maxWidth: 220 }}>
      <button
        type="button"
        onClick={handleToggle}
        disabled={loading}
        aria-pressed={subscribed}
        aria-label="Toggle push notifications"
        style={{
          position: 'relative', flexShrink: 0, width: 48, height: 44, padding: 0,
          background: 'transparent', border: 0, cursor: 'pointer', opacity: loading ? 0.6 : 1,
        }}
      >
        <span
          style={{
            position: 'absolute', top: '50%', left: 0, width: 48, height: 26, marginTop: -13, borderRadius: 13,
            background: subscribed ? 'var(--orange-btn)' : 'var(--border-hover)', transition: 'background-color .2s ease',
          }}
        >
          <span
            style={{
              position: 'absolute', top: 3, left: subscribed ? 25 : 3, width: 20, height: 20, borderRadius: '50%',
              background: 'var(--white)', transition: 'left .2s ease',
            }}
          />
        </span>
      </button>
      <span role="status" className="admin-form-note" style={{ margin: 0, textAlign: 'right' }}>{message}</span>
    </span>
  );
}
