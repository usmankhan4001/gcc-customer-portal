/** WhatsApp one-time codes, shared by sign-in (/api/auth/*) and the checkout number check (/api/orders/phone). */
import { randomInt } from 'crypto';
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { otpCodes, users } from '@/lib/db/schema';
import { isStaff } from '@/lib/staff/roles';
import { hashToken } from '@/lib/auth';
import { devOtpAllowed } from '@/lib/auth-policy';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { getWhatsAppConfig, sendTextMessage, sendWhatsAppOtp } from '@/lib/whatsapp';

const OTP_TTL_MINUTES = 10;
const MAX_OTP_ATTEMPTS = 5;

export function normalizePhone(phone: string): string {
  return phone.replace(/[^\d+]/g, '');
}

/**
 * 3 codes per number per 15 min and 10 per day (keyed on digits, so extra "+" signs don't open a new bucket),
 * 30 per client IP per hour: generous because a proxy can make many users share one IP.
 */
export function otpSendAllowed(number: string, request: Request): boolean {
  const digits = number.replace(/\D/g, '');
  return (
    rateLimit(`otp:phone:${digits}`, 3, 15 * 60 * 1000) &&
    rateLimit(`otp:day:${digits}`, 10, 24 * 60 * 60 * 1000) &&
    rateLimit(`otp:ip:${clientIp(request)}`, 30, 60 * 60 * 1000)
  );
}

/**
 * Stores a new code (hashed) and sends it. Throws if it cannot be stored, because it could never be verified.
 * `otp` is returned for the non-production sign-in demo only; never put it in a production response.
 */
export async function issueOtp(number: string): Promise<{ otp: string; sent: boolean }> {
  const otp = randomInt(100000, 999999).toString();
  await db.insert(otpCodes).values({
    whatsapp_number: number,
    otp_hash: hashToken(otp),
    expires_at: new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000),
  });

  const sent = await dispatchOtp(number, otp);
  // In production nobody received this code, so retire it: otherwise it only serves someone guessing it.
  if (!sent && !devOtpAllowed()) {
    await db
      .update(otpCodes)
      .set({ consumed: true })
      .where(and(eq(otpCodes.whatsapp_number, number), eq(otpCodes.otp_hash, hashToken(otp))));
  }
  return { otp, sent };
}

async function dispatchOtp(number: string, otp: string): Promise<boolean> {
  if (!getWhatsAppConfig().isConfigured) {
    console.warn('[Auth] WhatsApp credentials not configured; no code was sent.');
    return false;
  }
  try {
    // Official approved template first, direct text message as the fallback.
    if ((await sendWhatsAppOtp(number, otp)).success) return true;
    const text = await sendTextMessage(number, `Your GCC Startup verification code is: ${otp}. Valid for ${OTP_TTL_MINUTES} minutes.`);
    if (text.success) return true;
    console.warn('[WhatsApp] Both template and text message dispatch failed.');
  } catch (err) {
    console.error('[WhatsApp] Dispatch exception:', err);
  }
  return false;
}

/**
 * The client account for a number that has just passed a code check, created on first sign-in. Null for staff and
 * disabled accounts: a WhatsApp code is one factor, so staff use email, password and authenticator (/api/auth/login).
 * A database failure throws: never sign in a made-up user.
 */
export async function otpSignInUser(whatsappNumber: string) {
  let [user] = await db.select().from(users).where(eq(users.whatsapp_number, whatsappNumber)).limit(1);
  if (!user) {
    [user] = await db.insert(users).values({ whatsapp_number: whatsappNumber, role: 'client' }).returning();
  }
  return user.account_status === 'disabled' || isStaff(user.role) ? null : user;
}

/** Checks a code against the newest live one for this number and uses it up. `locked` = too many wrong guesses. */
export async function consumeOtp(number: string, code: string): Promise<'ok' | 'invalid' | 'locked'> {
  let isValid = false;
  try {
    const [candidate] = await db
      .select()
      .from(otpCodes)
      .where(and(eq(otpCodes.whatsapp_number, number), eq(otpCodes.consumed, false), gt(otpCodes.expires_at, new Date())))
      .orderBy(desc(otpCodes.created_at))
      .limit(1);

    // The in-memory count also stops parallel guesses that all read the same stored attempt count.
    if (
      candidate &&
      (candidate.attempts >= MAX_OTP_ATTEMPTS ||
        !rateLimit(`otp:verify:${candidate.id}`, MAX_OTP_ATTEMPTS, OTP_TTL_MINUTES * 60 * 1000))
    ) {
      return 'locked';
    }

    if (candidate && candidate.otp_hash === hashToken(code)) {
      // Atomic consume: of two concurrent correct submissions only one flips consumed false -> true.
      const [claimed] = await db
        .update(otpCodes)
        .set({ consumed: true })
        .where(and(eq(otpCodes.id, candidate.id), eq(otpCodes.consumed, false)))
        .returning({ id: otpCodes.id });
      isValid = Boolean(claimed);
    } else if (candidate) {
      await db
        .update(otpCodes)
        .set({ attempts: sql`${otpCodes.attempts} + 1` })
        .where(eq(otpCodes.id, candidate.id));
    }
  } catch (dbErr) {
    console.error('[Auth] DB lookup for OTP failed:', dbErr);
  }

  // Fixed dev code 123456, never in production.
  return isValid || (devOtpAllowed() && code === '123456') ? 'ok' : 'invalid';
}
