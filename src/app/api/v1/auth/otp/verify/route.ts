import { NextResponse } from 'next/server';
import { PLATFORMS, startAppSession, type Platform } from '@/lib/app-auth';
import { consumeOtp, normalizePhone, otpSignInUser } from '@/lib/otp';
import { recordSignal } from '@/lib/signals';

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/**
 * App sign-in with a WhatsApp code (send it with POST /api/auth/send-otp first).
 * { phone, otp, deviceName, platform: "android" | "ios" | "web" } -> { accessToken, refreshToken, expiresIn, isNewUser }
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const { phone, otp, platform } = body ?? {};
  const deviceName = typeof body?.deviceName === 'string' ? body.deviceName.trim().slice(0, 80) : '';
  if (typeof phone !== 'string' || typeof otp !== 'string' || !phone || !otp) return fail('Phone and OTP are required', 400);
  // Checked before the code is used up.
  if (!deviceName || !PLATFORMS.includes(platform as Platform)) return fail('deviceName and platform are required', 400);

  try {
    const number = normalizePhone(phone);
    const result = await consumeOtp(number, otp.trim());
    if (result === 'locked') return fail('Too many incorrect attempts. Please request a new code.', 429);
    if (result !== 'ok') return fail('Invalid or expired OTP', 400);

    const user = await otpSignInUser(number);
    if (!user) return fail('Staff accounts sign in with email and password.', 403);

    const tokens = await startAppSession(user.id, { name: deviceName, platform: platform as Platform });
    if (platform !== 'web') await recordSignal('app.installed', user.id, platform as string);
    return NextResponse.json({ ...tokens, isNewUser: !user.full_name }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[api/v1/auth/otp/verify] Error:', error);
    return fail('Internal server error', 500);
  }
}
