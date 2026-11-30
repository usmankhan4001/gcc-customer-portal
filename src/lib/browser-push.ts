/** Browser-side helpers for push and install reporting. */

/** True inside the Android app, which uses native push instead of Web Push. */
export const isNativeApp = () =>
  !!(window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();

export const NATIVE_PUSH_TOKEN_KEY = 'gcc_push_token';

const send = (url: string, method: string, body: unknown) =>
  fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** Before sign-out: this browser or phone stops receiving the account's notifications. Never blocks signing out. */
export async function stopPushOnThisDevice(): Promise<void> {
  try {
    const token = localStorage.getItem(NATIVE_PUSH_TOKEN_KEY);
    if (token) await send('/api/v1/devices', 'DELETE', { token });
    const sub = await (await navigator.serviceWorker?.getRegistration())?.pushManager.getSubscription();
    if (sub) {
      await send('/api/push/unsubscribe', 'POST', { endpoint: sub.endpoint });
      await sub.unsubscribe();
    }
  } catch (error) {
    console.warn('Could not turn off push on this device', error);
  }
}
