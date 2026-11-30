import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { deletionMethod } from '@/lib/account/confirm';
import { deleteClientAccount, DeletionBlockedError, purgeQueuedFiles } from '@/lib/account/delete';
import { verifyPassword } from '@/lib/auth';
import { db } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { consumeOtp, normalizePhone } from '@/lib/otp';
import { rateLimit } from '@/lib/rate-limit';
import { getServerSession } from '@/lib/session';

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/**
 * { confirm: "DELETE", password? , otp? } permanently deletes the caller's own client account. A signed-in session
 * is not enough on its own: accounts with a password or a real number must prove it again.
 */
export async function POST(request: Request) {
  const session = await getServerSession();
  if (!session) return fail('Unauthorized', 401);
  const body = (await request.json().catch(() => null)) as { confirm?: unknown; password?: unknown; otp?: unknown } | null;

  const [user] = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);
  // Staff accounts are never deleted this way; the database role decides, not the token.
  if (!user || user.role !== 'client' || user.account_status !== 'active') return fail('This account cannot be deleted here.', 403);
  if (body?.confirm !== 'DELETE') return fail('Type DELETE to confirm.', 400);
  if (!rateLimit(`account-delete:${user.id}`, 5, 15 * 60 * 1000)) return fail('Too many attempts. Try again later.', 429);

  const method = deletionMethod(user);
  if (method === 'password') {
    if (typeof body.password !== 'string' || !verifyPassword(body.password, user.password_hash!)) {
      return fail('That password is not correct.', 403);
    }
  } else if (method === 'code') {
    const otp = typeof body.otp === 'string' ? body.otp.trim() : '';
    if (!otp || (await consumeOtp(normalizePhone(user.whatsapp_number), otp)) !== 'ok') {
      return fail('That code is not correct or has expired.', 403);
    }
  }

  try {
    await deleteClientAccount(user.id);
  } catch (error) {
    if (error instanceof DeletionBlockedError) return fail(error.message, 409);
    console.error('[account/delete] failed', error);
    return fail('Your account could not be deleted and nothing was changed. Please try again or contact support.', 500);
  }
  // The account is gone whatever happens here; the daily job retries any file that is left.
  await purgeQueuedFiles().catch((error) => console.error('[account/delete] file purge failed', error));

  const response = NextResponse.json({ success: true });
  response.cookies.set('gcc_session', '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return response;
}
