/**
 * What the portal does inside the Android shell (mobile/). The shell loads this website, and Capacitor injects its
 * plugins as window.Capacitor.Plugins, so the web app needs no Capacitor package.
 */
import { NATIVE_PUSH_TOKEN_KEY } from './browser-push';

type Listen = (event: string, handler: (data: any) => void) => unknown;

export interface NativePlugins {
  PushNotifications?: {
    addListener: Listen;
    checkPermissions: () => Promise<{ receive: string }>;
    requestPermissions: () => Promise<{ receive: string }>;
    register: () => Promise<void>;
  };
  App?: { addListener: Listen; getLaunchUrl: () => Promise<{ url?: string } | undefined> };
}

const LAUNCH_KEY = 'gcc_launch_url';

export const nativePlugins = (): NativePlugins =>
  (window as { Capacitor?: { Plugins?: NativePlugins } }).Capacitor?.Plugins ?? {};

/** The path to open for a link, only if it points at this portal. Takes full URLs and "/paths". */
export function deepLinkPath(link: unknown, origin: string): string | null {
  if (typeof link !== 'string' || !link || !URL.canParse(link, origin)) return null;
  const url = new URL(link, origin);
  return url.origin === origin ? url.pathname + url.search + url.hash : null;
}

/** Opens tapped notifications and app links. Call once per page load. */
export function listenForLinks(plugins: NativePlugins) {
  const open = (link: unknown) => {
    const path = deepLinkPath(link, window.location.origin);
    if (path && path !== window.location.pathname + window.location.search + window.location.hash) {
      window.location.assign(path);
    }
  };
  plugins.PushNotifications?.addListener('pushNotificationActionPerformed', (e) => open(e?.notification?.data?.url));
  plugins.App?.addListener('appUrlOpen', (e) => open(e?.url));
  // The link that started the app. It is reported again after every page load, so act on it once.
  plugins.App?.getLaunchUrl().then((launch) => {
    if (!launch?.url || sessionStorage.getItem(LAUNCH_KEY) === launch.url) return;
    sessionStorage.setItem(LAUNCH_KEY, launch.url);
    open(launch.url);
  });
}

/** Sends the phone's push token to the account. `done(false)` means try again later (for example, signed out). */
export async function registerForPush(plugins: NativePlugins, done: (ok: boolean) => void) {
  const push = plugins.PushNotifications;
  if (!push) return;
  await push.addListener('registration', async ({ value }) => {
    const res = await fetch('/api/v1/devices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: value, platform: 'android' }),
    }).catch(() => null);
    if (res?.ok) localStorage.setItem(NATIVE_PUSH_TOKEN_KEY, value);
    done(!!res?.ok);
  });
  await push.addListener('registrationError', () => done(false));
  let { receive } = await push.checkPermissions();
  if (receive.startsWith('prompt')) ({ receive } = await push.requestPermissions());
  if (receive === 'granted') await push.register();
}
