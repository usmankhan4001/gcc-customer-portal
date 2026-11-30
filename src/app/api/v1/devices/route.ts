import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { deviceTokens } from '@/lib/db/schema';
import { getServerSession } from '@/lib/session';
import { recordSignal } from '@/lib/signals';

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

async function read(request: Request) {
  const session = await getServerSession();
  const body = (await request.json().catch(() => null)) as { token?: unknown; platform?: unknown } | null;
  const token = typeof body?.token === 'string' && /^\S{20,4096}$/.test(body.token) ? body.token : '';
  return { session, token, platform: body?.platform };
}

/** { token, platform: "android" | "ios" } registers this device for push. Safe to repeat on every app start. */
export async function POST(request: Request) {
  const { session, token, platform } = await read(request);
  if (!session) return fail('Unauthorized', 401);
  if (!token || (platform !== 'android' && platform !== 'ios')) return fail('A device token and platform are required', 400);

  // A token belongs to the app install: whoever is signed in on it now receives its notifications.
  const values = { user_id: session.userId, platform: platform as 'android' | 'ios', last_seen_at: new Date() };
  await db.insert(deviceTokens).values({ ...values, token }).onConflictDoUpdate({ target: deviceTokens.token, set: values });
  await recordSignal('app.installed', session.userId, platform);
  await recordSignal('push.opted_in', session.userId, platform);
  return NextResponse.json({ success: true });
}

/** { token } stops push to this device. */
export async function DELETE(request: Request) {
  const { session, token } = await read(request);
  if (!session) return fail('Unauthorized', 401);
  if (!token) return fail('A device token is required', 400);
  await db.delete(deviceTokens).where(and(eq(deviceTokens.token, token), eq(deviceTokens.user_id, session.userId)));
  return NextResponse.json({ success: true });
}
