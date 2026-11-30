import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { deletionMethod } from '@/lib/account/confirm';
import { devOtpAllowed } from '@/lib/auth-policy';
import { db } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { issueOtp, normalizePhone, otpSendAllowed } from '@/lib/otp';
import { getServerSession } from '@/lib/session';

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Sends the signed-in client a WhatsApp code to confirm account deletion. Only ever to their own stored number. */
export async function POST(request: Request) {
  const session = await getServerSession();
  if (!session) return fail('Unauthorized', 401);
  const [user] = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);
  if (!user || user.role !== 'client') return fail('This account cannot be deleted here.', 403);
  if (deletionMethod(user) !== 'code') return fail('This account does not use a code to confirm.', 409);

  const number = normalizePhone(user.whatsapp_number);
  if (!otpSendAllowed(number, request)) return fail('Too many codes requested. Try again later.', 429);
  const { sent } = await issueOtp(number);
  if (!sent && !devOtpAllowed()) {
    return fail('We could not send the code, so nothing was deleted. Please try again or contact support.', 503);
  }
  return NextResponse.json({ success: true });
}
