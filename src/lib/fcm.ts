/** Firebase Cloud Messaging, HTTP v1. Off unless FCM_SERVICE_ACCOUNT_JSON holds a service-account key. */
import { importPKCS8, SignJWT } from 'jose';
import type { PushPayload } from './push';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

export function fcmAccount(): ServiceAccount | null {
  const raw = process.env.FCM_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    const a = JSON.parse(raw) as Partial<ServiceAccount>;
    if (a.project_id && a.client_email && a.private_key) return a as ServiceAccount;
  } catch {
    // reported below, without echoing the value
  }
  console.error('[fcm] FCM_SERVICE_ACCOUNT_JSON is not a service-account key; app push is off');
  return null;
}

let cached: { token: string; for: string; until: number } | null = null;

async function accessToken(account: ServiceAccount): Promise<string> {
  if (cached && cached.for === account.client_email && cached.until > Date.now()) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({ scope: SCOPE })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(account.client_email)
    .setAudience(TOKEN_URL)
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(await importPKCS8(account.private_key, 'RS256'));
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
  if (!res.ok || !data?.access_token) throw new Error(`FCM sign-in failed with status ${res.status}`);
  const until = Date.now() + ((data.expires_in ?? 3600) - 60) * 1000;
  cached = { token: data.access_token, for: account.client_email, until };
  return data.access_token;
}

interface FcmError {
  error?: { details?: { errorCode?: string; fieldViolations?: { field?: string }[] }[] };
}

/** `invalid` = Firebase says this device token will never work again, so the caller deletes it. */
export async function sendFcm(
  account: ServiceAccount,
  deviceToken: string,
  payload: PushPayload
): Promise<'sent' | 'invalid' | 'failed'> {
  try {
    const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await accessToken(account)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          token: deviceToken,
          notification: { title: payload.title, body: payload.body },
          data: { url: payload.url ?? '/notifications' },
          ...(payload.tag ? { android: { notification: { tag: payload.tag } } } : {}),
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return 'sent';
    if (res.status === 401) cached = null;
    const details = ((await res.json().catch(() => null)) as FcmError | null)?.error?.details ?? [];
    // Not every 400 is the token's fault: deleting on any error would wipe every device after one bad message.
    const dead = details.some(
      (d) => d.errorCode === 'UNREGISTERED' || d.fieldViolations?.some((v) => v.field === 'message.token')
    );
    if (dead) return 'invalid';
    console.error(`[fcm] send failed with status ${res.status}`);
    return 'failed';
  } catch (error) {
    console.error('[fcm] send failed', error);
    return 'failed';
  }
}
