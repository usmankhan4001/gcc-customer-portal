import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { generateToken } from '@/lib/auth';
import { isStaff } from '@/lib/staff/roles';
import { consumeOtp, normalizePhone } from '@/lib/otp';

export async function POST(request: Request) {
  try {
    let body: any = {};
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { phone, otp } = body || {};

    if (!phone || !otp || typeof phone !== 'string' || typeof otp !== 'string') {
      return NextResponse.json({ success: false, error: 'Phone and OTP are required' }, { status: 400 });
    }

    const whatsappNumber = normalizePhone(phone);
    const result = await consumeOtp(whatsappNumber, otp.trim());

    if (result === 'locked') {
      return NextResponse.json(
        { success: false, error: 'Too many incorrect attempts. Please request a new code.' },
        { status: 429 }
      );
    }
    if (result !== 'ok') {
      return NextResponse.json({ success: false, error: 'Invalid or expired OTP' }, { status: 400 });
    }

    // A database failure here is a 500: never issue a session for a made-up user.
    let [user] = await db.select().from(users).where(eq(users.whatsapp_number, whatsappNumber)).limit(1);
    if (!user) {
      [user] = await db
        .insert(users)
        .values({ whatsapp_number: whatsappNumber, role: 'client' })
        .returning();
    }

    // A WhatsApp code is one factor. Staff must sign in with email, password and their authenticator code
    // (/api/auth/login), and a disabled account can never sign in by any route.
    if (user.account_status === 'disabled' || isStaff(user.role)) {
      return NextResponse.json(
        { success: false, error: 'Staff accounts sign in with email and password.' },
        { status: 403 }
      );
    }

    const token = await generateToken({
      userId: user.id,
      email: user.email ?? '',
      role: user.role || 'client',
    });

    const cookieStore = await cookies();
    cookieStore.set('gcc_session', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7, // 7 days, matches the token's own expiry
    });

    return NextResponse.json({
      success: true,
      isNewUser: !user.full_name,
    });
  } catch (error) {
    console.error('Error verifying OTP:', error);
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
