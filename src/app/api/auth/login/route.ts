import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { eq, or } from 'drizzle-orm';
import { db } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { generateToken, verifyPassword } from '@/lib/auth';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { ROLE_HOME, toStaffRole } from '@/lib/staff/roles';
import { staff2faRequired } from '@/lib/staff/session';
import { recordAudit } from '@/lib/staff/audit';
import { decryptSecret, verifyTotp } from '@/lib/staff/totp';

export async function POST(request: Request) {
  try {
    // portal: 'staff' is the staff sign-in page. Both pages use the same user directory.
    const { identifier, password, code, portal } = await request.json();

    if (!identifier || !password) {
      return NextResponse.json(
        { error: 'Please provide your email/phone and password.' },
        { status: 400 }
      );
    }

    const cleanIdentifier = String(identifier).trim();
    const cleanPhone = cleanIdentifier.replace(/\s+/g, '');

    // 5 attempts per identifier+IP per 15 min, 30 per identifier from anywhere (the IP is forgeable);
    // same answer whether or not the account exists.
    const account = cleanPhone.toLowerCase();
    if (
      !rateLimit(`login:${account}|${clientIp(request)}`, 5, 15 * 60 * 1000) ||
      !rateLimit(`login:${account}`, 30, 15 * 60 * 1000)
    ) {
      return NextResponse.json({ error: 'Too many attempts. Please try again in a few minutes.' }, { status: 429 });
    }

    // Search user by email or WhatsApp number
    const [user] = await db
      .select()
      .from(users)
      .where(
        or(
          eq(users.email, cleanIdentifier.toLowerCase()),
          eq(users.whatsapp_number, cleanPhone),
          eq(users.whatsapp_number, cleanIdentifier)
        )
      )
      .limit(1);

    // No auto-creation of accounts here. This route used to create a super_admin with a published password
    // whenever admin@gccstartup.com did not exist; local test accounts come from scripts/seed-test-users.ts.
    if (!user || !user.password_hash) {
      return NextResponse.json(
        {
          error:
            'Invalid credentials. If you have not set a password, you can sign in using WhatsApp OTP or complete registration.',
        },
        { status: 401 }
      );
    }

    const isValid = verifyPassword(password, user.password_hash);
    if (!isValid) {
      return NextResponse.json(
        { error: 'Incorrect password. Please try again or use WhatsApp OTP.' },
        { status: 401 }
      );
    }

    // Disabled accounts (offboarded staff) can never sign in. Checked after the password so the answer for a
    // wrong password is the same whether or not the account exists.
    if (user.account_status === 'disabled') {
      return NextResponse.json({ error: 'This account is disabled. Contact your administrator.' }, { status: 403 });
    }

    const role = toStaffRole(user.role);
    if (portal === 'staff' && !role) {
      return NextResponse.json({ error: 'This sign-in is for staff. Clients sign in from the main sign-in page.' }, { status: 403 });
    }
    // Only the Super Admin keeps the client-facing sign-in; every other staff member uses the staff one.
    if (portal !== 'staff' && role && role !== 'super_admin') {
      return NextResponse.json({ error: 'Staff sign in on the staff sign-in page.', staffLogin: true }, { status: 403 });
    }

    // Staff with an authenticator enrolled must give the 6-digit code too, whether or not it is required.
    // Staff without one get a session that can only set it up while REQUIRE_STAFF_2FA is on.
    const mfa = !!role && user.totp_enabled;
    if (mfa) {
      const given = typeof code === 'string' ? code.trim() : '';
      if (!given) {
        return NextResponse.json(
          { error: 'Enter the 6-digit code from your authenticator app.', needsCode: true },
          { status: 401 }
        );
      }
      // Per account as well, so changing IP does not buy more guesses.
      if (!rateLimit(`totp:${user.id}`, 10, 15 * 60 * 1000)) {
        return NextResponse.json({ error: 'Too many attempts. Please try again in a few minutes.' }, { status: 429 });
      }
      if (!user.totp_secret || !verifyTotp(decryptSecret(user.totp_secret), given)) {
        return NextResponse.json({ error: 'That code is not right or has expired.', needsCode: true }, { status: 401 });
      }
    }

    await db.update(users).set({ last_login_at: new Date() }).where(eq(users.id, user.id));

    const token = await generateToken({
      userId: user.id,
      email: user.email ?? '',
      role: user.role,
      mfa,
    });
    if (role) {
      await recordAudit(db, { userId: user.id, name: user.full_name, role: user.role }, { action: 'staff.signed_in', entityType: 'user', entityId: user.id, details: { twoFactor: mfa } });
    }

    const cookieStore = await cookies();
    cookieStore.set('gcc_session', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7, // 7 days
    });

    return NextResponse.json({
      success: true,
      // Where to go next: a staff member who still has to set up two-factor goes straight there.
      home: !role ? '/dashboard' : !mfa && staff2faRequired() ? '/admin/security' : ROLE_HOME[role],
      user: {
        id: user.id,
        fullName: user.full_name,
        email: user.email,
        whatsappNumber: user.whatsapp_number,
        role: user.role,
      },
    });
  } catch (error) {
    console.error('[api/auth/login] Error:', error);
    return NextResponse.json(
      { error: 'Authentication failed. Please try again.' },
      { status: 500 }
    );
  }
}
