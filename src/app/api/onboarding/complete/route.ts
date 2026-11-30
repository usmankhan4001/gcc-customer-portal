import { randomUUID } from 'crypto';
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { desc, eq, or } from 'drizzle-orm';
import { generateToken, hashPassword, verifyToken } from '@/lib/auth';
import { db } from '@/lib/db';
import { leads, users } from '@/lib/db/schema';
import { classifyPersona, bandFromAnnualProfit, type PersonaSignals } from '@/lib/persona';
import { captureServerEvent, identifyServer } from '@/lib/posthog-server';
import { sendWelcomeEmail } from '@/lib/email';
import { isStaff } from '@/lib/staff/roles';
import { logSystemEvent } from '@/lib/events';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { BUDGET_BANDS, GOALS, TIMELINES, oneOf, profileError } from '@/lib/onboarding/wizard';

const TAKEN = 'An account with these details already exists. Please sign in instead.';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const {
      fullName,
      email,
      countryOfResidence,
      goal,
      budgetBand,
      timeline,
      wantsRelocation,
      password,
      phone,
    } = body;

    if (typeof fullName !== 'string' || typeof email !== 'string' || !fullName.trim() || !email.trim()) {
      return NextResponse.json(
        { error: 'Full legal name and email address are required.' },
        { status: 400 }
      );
    }
    const invalid = profileError({ fullName, email });
    if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
    // A short password used to be dropped silently, leaving an account nobody could sign in to with it.
    if (password && (typeof password !== 'string' || password.length < 6)) {
      return NextResponse.json({ error: 'Password must be at least 6 characters long.' }, { status: 400 });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const cleanPhone = phone ? String(phone).replace(/[^\d+]/g, '') : null;

    // Check if request already has an active session
    const cookieStore = await cookies();
    const existingToken = cookieStore.get('gcc_session')?.value;
    let existingSession = existingToken ? await verifyToken(existingToken) : null;

    // Hash password if provided
    const passwordHash: string | undefined = password ? hashPassword(password) : undefined;

    let user: any = null;

    if (existingSession?.userId) {
      const [existingUser] = await db
        .select()
        .from(users)
        .where(eq(users.id, existingSession.userId))
        .limit(1);
      user = existingUser;
    }

    // Never attach to or modify an existing account by email/phone alone: that would let anyone
    // reset a victim's password and take over their session. Existing users must sign in first.
    if (!user) {
      const matchQueries = [eq(users.email, cleanEmail)];
      if (cleanPhone) matchQueries.push(eq(users.whatsapp_number, cleanPhone));

      const [foundUser] = await db
        .select({ id: users.id })
        .from(users)
        .where(or(...matchQueries))
        .limit(1);
      if (foundUser) {
        return NextResponse.json({ error: TAKEN }, { status: 409 });
      }
      if (!rateLimit(`onboarding:${clientIp(request)}`, 20, 60 * 60 * 1000)) {
        return NextResponse.json({ error: 'Too many sign-ups from this connection. Please try again later.' }, { status: 429 });
      }
    }

    // This route writes the password and issues a session, so it would sidestep staff sign-in and its audit.
    if (user && isStaff(user.role)) {
      return NextResponse.json({ error: 'Staff accounts are managed in the admin.' }, { status: 403 });
    }

    if (user) {
      const updateData: Record<string, any> = {
        updated_at: new Date(),
      };
      if (fullName) updateData.full_name = fullName;
      if (cleanEmail) updateData.email = cleanEmail;
      if (countryOfResidence) updateData.country_of_residence = countryOfResidence;
      if (passwordHash) updateData.password_hash = passwordHash;
      // This number is unverified: never let it replace one the account already has.
      if (cleanPhone && (!user.whatsapp_number || user.whatsapp_number.startsWith('temp_'))) {
        updateData.whatsapp_number = cleanPhone;
      }

      const [updated] = await db
        .update(users)
        .set(updateData)
        .where(eq(users.id, user.id))
        .returning();
      user = updated;
    } else {
      // Create fresh user account
      const [created] = await db
        .insert(users)
        .values({
          whatsapp_number: cleanPhone || `temp_${randomUUID()}`,
          email: cleanEmail,
          full_name: fullName,
          country_of_residence: countryOfResidence || 'UAE',
          password_hash: passwordHash,
          role: 'client',
        })
        .returning();
      user = created;
    }

    if (!user) {
      return NextResponse.json({ error: 'Could not complete user registration.' }, { status: 500 });
    }

    // Mint session token & set session cookie
    const token = await generateToken({
      userId: user.id,
      email: user.email ?? '',
      role: user.role,
    });

    cookieStore.set('gcc_session', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7, // 7 days
    });

    // The account and cookie exist from here on, so a failed note about them must not report "registration failed".
    let classification: ReturnType<typeof classifyPersona> | undefined;
    try {
      // Dedup persona signals
      const matchConditions = [];
      if (user.email) matchConditions.push(eq(leads.email, user.email));
      if (user.whatsapp_number && !user.whatsapp_number.startsWith('temp_')) {
        matchConditions.push(eq(leads.whatsapp_number, user.whatsapp_number));
      }

      let existingLead = null;
      if (matchConditions.length > 0) {
        const [foundLead] = await db
          .select()
          .from(leads)
          .where(or(...matchConditions))
          .orderBy(desc(leads.created_at))
          .limit(1);
        existingLead = foundLead;
      }

      const band = BUDGET_BANDS.find((b) => b.value === budgetBand);
      const signals: PersonaSignals = {
        revenueBand: band ? bandFromAnnualProfit(band.midpoint) : undefined,
        wantsRelocation: !!wantsRelocation,
        primaryInterestJurisdiction: existingLead?.primary_interest_jurisdiction ?? undefined,
      };

      classification = classifyPersona(signals, {
        persona_tag: existingLead?.persona_tag ?? undefined,
        estimated_revenue_band: existingLead?.estimated_revenue_band ?? undefined,
        industry_risk_tier: existingLead?.industry_risk_tier ?? undefined,
        primary_interest_jurisdiction: existingLead?.primary_interest_jurisdiction ?? undefined,
      });

      // A lead already linked to an account is left alone.
      if (existingLead && !existingLead.converted_user_id) {
        await db
          .update(leads)
          .set({
            converted_user_id: user.id,
            persona_tag: classification.persona_tag,
            funnel_track: classification.funnel_track,
            ...(signals.revenueBand ? { estimated_revenue_band: signals.revenueBand } : {}),
          })
          .where(eq(leads.id, existingLead.id));
      }

      // The answers themselves, for staff and lead scoring.
      await logSystemEvent({
        eventType: 'lead.onboarding_completed',
        userId: user.id,
        leadId: existingLead?.id,
        payload: {
          goal: oneOf(GOALS, goal) ?? null,
          timeline: oneOf(TIMELINES.map((t) => t.value), timeline) ?? null,
          budgetBand: band?.value ?? null,
          wantsRelocation: !!wantsRelocation,
          personaTag: classification.persona_tag,
          funnelTrack: classification.funnel_track,
        },
      });
    } catch (error) {
      console.error('[api/onboarding/complete] Could not record onboarding answers:', error);
    }

    identifyServer(user.id, {
      email: user.email,
      whatsapp_number: user.whatsapp_number,
      country_of_residence: countryOfResidence || user.country_of_residence,
      persona_tag: classification?.persona_tag,
      funnel_track: classification?.funnel_track,
    });
    captureServerEvent(user.id, 'registration_completed', { funnel_track: classification?.funnel_track });

    if (user.email) {
      sendWelcomeEmail(user.email, user.full_name || 'Valued Client', 'GCC Startup').catch((err) => {
        console.error('[onboarding/complete] Welcome email error:', err);
      });
    }

    return NextResponse.json({
      success: true,
      user: {
        id: user.id,
        fullName: user.full_name,
        email: user.email,
        whatsappNumber: user.whatsapp_number,
      },
      funnel_track: classification?.funnel_track,
      persona_tag: classification?.persona_tag,
    });
  } catch (error) {
    // A signed-in client changing to an email or number another account holds (Postgres unique violation).
    const pg = error as { code?: string; cause?: { code?: string } };
    if ((pg.code ?? pg.cause?.code) === '23505') return NextResponse.json({ error: TAKEN }, { status: 409 });
    console.error('[api/onboarding/complete] Error:', error);
    return NextResponse.json({ error: 'Failed to complete registration.' }, { status: 500 });
  }
}
