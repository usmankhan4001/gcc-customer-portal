/** WhatsApp one-time codes, shared by sign-in (/api/auth/*) and the checkout number check (/api/orders/phone). */
import { randomInt } from 'crypto';
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { otpCodes } from '@/lib/db/schema';
import { hashToken } from '@/lib/auth';
import { devOtpAllowed } from '@/lib/auth-policy';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { getWhatsAppConfig, sendTextMessage, sendWhatsAppOtp } from '@/lib/whatsapp';

const OTP_TTL_MINUTES = 10;
const MAX_OTP_ATTEMPTS = 5;

export function normalizePhone(phone: string): string {
  return phone.replace(/[^\d+]/g, '');
}

/** 3 codes per number per 15 min, 10 per client IP per hour (WhatsApp cost and abuse). */
export function otpSendAllowed(number: string, request: Request): boolean {
  return rateLimit(`otp:phone:${number}`, 3, 15 * 60 * 1000) && rateLimit(`otp:ip:${clientIp(request)}`, 10, 60 * 60 * 1000);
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

  if (!getWhatsAppConfig().isConfigured) {
    console.warn('[Auth] WhatsApp credentials not configured; no code was sent.');
    return { otp, sent: false };
  }
  try {
    // Official approved template first, direct text message as the fallback.
    if ((await sendWhatsAppOtp(number, otp)).success) return { otp, sent: true };
    const text = await sendTextMessage(number, `Your GCC Startup verification code is: ${otp}. Valid for ${OTP_TTL_MINUTES} minutes.`);
    if (text.success) return { otp, sent: true };
    console.warn('[WhatsApp] Both template and text message dispatch failed.');
  } catch (err) {
    console.error('[WhatsApp] Dispatch exception:', err);
  }
  return { otp, sent: false };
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

    if (candidate && candidate.attempts >= MAX_OTP_ATTEMPTS) return 'locked';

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
