import webpush from 'web-push';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { deviceTokens, pushSubscriptions } from '@/lib/db/schema';
import { fcmAccount, sendFcm } from './fcm';

const webPushConfigured = () => !!(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);

let configured = false;
function ensureConfigured() {
  if (configured) return;
  const subject = process.env.VAPID_SUBJECT || 'mailto:it-team@gccstartup.com';
  webpush.setVapidDetails(subject, process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
  configured = true;
}

export interface PushSubscriptionData {
  endpoint: string;
  p256dh_key: string;
  auth_key: string;
}

export interface PushPayload {
  title: string;
  body: string;
  /** Path in the portal to open on tap. */
  url?: string;
  tag?: string;
}

/** One browser (Web Push) subscription. `expired` = gone for good, so the caller deletes it. */
export async function sendPushNotification(
  subscription: PushSubscriptionData,
  payload: PushPayload
): Promise<{ success: boolean; expired?: boolean }> {
  try {
    ensureConfigured();
    await webpush.sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh_key, auth: subscription.auth_key },
      },
      JSON.stringify({ title: payload.title, body: payload.body, url: payload.url, tag: payload.tag }),
      { timeout: 10_000 }
    );
    return { success: true };
  } catch (error: any) {
    // 404/410 means the subscription is gone (user uninstalled, cleared data, etc.).
    const expired = error?.statusCode === 404 || error?.statusCode === 410;
    if (!expired) {
      console.error('Failed to send push notification:', error);
    }
    return { success: false, expired };
  }
}

/**
 * Sends to every device of a user: app installs through FCM, browsers through Web Push. Dead tokens and
 * subscriptions are deleted. Never throws, because the change being announced has already happened. A channel
 * with no keys configured is skipped.
 */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<{ sent: number; failed: number }> {
  const result = { sent: 0, failed: 0 };
  const count = (ok: boolean) => (ok ? result.sent++ : result.failed++);

  const toBrowsers = async () => {
    if (!webPushConfigured()) return;
    const subs = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.user_id, userId));
    await Promise.all(
      subs.map(async (sub) => {
        const r = await sendPushNotification(sub, payload);
        count(r.success);
        if (r.expired) await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
      })
    );
  };

  const toApps = async () => {
    const account = fcmAccount();
    if (!account) return;
    const devices = await db.select().from(deviceTokens).where(eq(deviceTokens.user_id, userId));
    await Promise.all(
      devices.map(async (device) => {
        const r = await sendFcm(account, device.token, payload);
        count(r === 'sent');
        if (r === 'invalid') await db.delete(deviceTokens).where(eq(deviceTokens.id, device.id));
      })
    );
  };

  for (const r of await Promise.allSettled([toBrowsers(), toApps()])) {
    if (r.status === 'rejected') console.error('[push] could not send', r.reason);
  }
  return result;
}
