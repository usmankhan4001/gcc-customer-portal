import { NextResponse } from 'next/server';
import { devOtpAllowed } from '@/lib/auth-policy';
import { issueOtp, normalizePhone, otpSendAllowed } from '@/lib/otp';

export async function POST(request: Request) {
  try {
    let body: any = {};
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid JSON request body' }, { status: 400 });
    }

    const { phone } = body || {};

    if (!phone || typeof phone !== 'string' || phone.trim().length < 5) {
      return NextResponse.json({ success: false, error: 'Valid phone number is required' }, { status: 400 });
    }

    const whatsappNumber = normalizePhone(phone);

    if (!otpSendAllowed(whatsappNumber, request)) {
      return NextResponse.json(
        { success: false, error: 'Too many code requests. Please wait a few minutes and try again.' },
        { status: 429 }
      );
    }

    // Storing the code MUST succeed for verification to work.
    let issued: { otp: string; sent: boolean };
    try {
      issued = await issueOtp(whatsappNumber);
    } catch (dbErr) {
      console.error('[Auth] CRITICAL: Database insert for OTP failed — verification will be impossible:', dbErr);
      return NextResponse.json(
        { success: false, error: 'Failed to store verification code. Please try again.' },
        { status: 500 }
      );
    }

    // In production a failed send is an error, and the code is never returned to the caller.
    if (!issued.sent && !devOtpAllowed()) {
      return NextResponse.json(
        { success: false, error: 'Could not send the verification code. Please try again.' },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      message: issued.sent ? 'OTP sent via WhatsApp' : 'Verification code generated (Demo mode active)',
      devOtp: devOtpAllowed() ? issued.otp : undefined,
    });
  } catch (error) {
    console.error('Error sending OTP:', error);
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
