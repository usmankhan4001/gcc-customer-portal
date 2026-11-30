'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { isNativeApp } from '@/lib/browser-push';
import { listenForLinks, nativePlugins, registerForPush } from '@/lib/native-bridge';

// Pages only a signed-in client reaches: notifications are not asked for before then.
const SIGNED_IN = /^\/(dashboard|services|vault|profile|support|notifications|checkout)(\/|$)/;

/** Does nothing in a browser. In the Android app: deep links, notification taps and push registration. */
export default function NativeBridge() {
  const pathname = usePathname();
  const registering = useRef(false);

  useEffect(() => {
    if (isNativeApp()) listenForLinks(nativePlugins());
  }, []);

  useEffect(() => {
    if (!isNativeApp() || registering.current || !SIGNED_IN.test(pathname)) return;
    registering.current = true;
    registerForPush(nativePlugins(), (ok) => {
      if (!ok) registering.current = false;
    }).catch((error) => console.warn('Push registration failed', error));
  }, [pathname]);

  return null;
}
