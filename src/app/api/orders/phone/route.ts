import { NextResponse } from 'next/server';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { db } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { getServerSession } from '@/lib/session';
import { devOtpAllowed } from '@/lib/auth-policy';
import { toE164 } from '@/lib/catalog/order';
import { consumeOtp, issueOtp, otpSendAllowed } from '@/lib/otp';
import { phoneVariants } from '@/lib/kyc-reference';
import { rateLimit } from '@/lib/rate-limit';
import { recordAudit } from '@/lib/staff/audit';

/**
 * Proves the signed-in client holds the WhatsApp number given in "Your details". Separate from /api/auth/*,
 * which signs people in: this never changes who is signed in and never returns a code.
 *   POST { phone }        sends a code
 *   PUT  { phone, code }  checks it and records the number as verified
 */

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const TOO_MANY = 'Too many attempts. Please wait a few minutes and try again.';
const TAKEN = 'This number belongs to another account. Sign in to that account, or use a different number.';

async function read(request: Request) {
  const session = await getServerSession();
  const body = (await request.json().catch(() => null)) as { phone?: unknown; code?: unknown } | null;
  return { session, phone: toE164(body?.phone), code: typeof body?.code === 'string' ? body.code.trim() : '' };
}

export async function POST(request: Request) {
  const { session, phone } = await read(request);
  if (!session) return fail('Please sign in to continue.', 401);
  if (!phone) return fail('Enter your WhatsApp number with its country code.', 400);
  if (!rateLimit(`otp:user:${session.userId}`, 5, 60 * 60 * 1000) || !otpSendAllowed(phone, request)) return fail(TOO_MANY, 429);

  try {
    const { sent } = await issueOtp(phone);
    // Outside production the fixed development code still works, so a missing WhatsApp setup is not an error there.
    if (!sent && !devOtpAllowed()) return fail('Could not send the code. Check the number and try again.', 502);
  } catch (error) {
    console.error('[orders/phone] could not store a code:', error);
    return fail('Could not send the code. Please try again.', 500);
  }
  return NextResponse.json({ success: true });
}

export async function PUT(request: Request) {
  const { session, phone, code } = await read(request);
  if (!session) return fail('Please sign in to continue.', 401);
  if (!phone || !/^\d{6}$/.test(code)) return fail('Enter the 6-digit code sent to your WhatsApp.', 400);
  if (!rateLimit(`otp:verify:${session.userId}`, 10, 15 * 60 * 1000)) return fail(TOO_MANY, 429);

  const result = await consumeOtp(phone, code);
  if (result === 'locked') return fail('Too many incorrect attempts. Please request a new code.', 429);
  if (result !== 'ok') return fail('That code is not right or has expired.', 400);

  // Checked only after the code, so nobody can ask which numbers have accounts.
  const [other] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(inArray(users.whatsapp_number, phoneVariants(phone)), ne(users.id, session.userId)))
    .limit(1);
  if (other) return fail(TAKEN, 409);

  const now = new Date();
  const [user] = await db
    .update(users)
    .set({ whatsapp_number: phone, whatsapp_verified_number: phone, whatsapp_verified_at: now, updated_at: now })
    .where(eq(users.id, session.userId))
    .returning({ id: users.id, name: users.full_name });
  if (!user) return fail('Please sign in to continue.', 401);
  await recordAudit(db, { userId: user.id, name: user.name, role: 'client' }, { action: 'user.whatsapp_verified', entityType: 'user', entityId: user.id });

  return NextResponse.json({ success: true, phone });
}
