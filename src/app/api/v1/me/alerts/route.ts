import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { getServerSession } from '@/lib/session';

/** { email?: boolean, whatsapp?: boolean } the caller's own alert choices. Payment notices are always sent. */
export async function PATCH(request: Request) {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { email?: unknown; whatsapp?: unknown } | null;
  const set = {
    ...(typeof body?.email === 'boolean' ? { email_alerts_enabled: body.email } : {}),
    ...(typeof body?.whatsapp === 'boolean' ? { whatsapp_alerts_enabled: body.whatsapp } : {}),
  };
  if (!Object.keys(set).length) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 });
  await db.update(users).set({ ...set, updated_at: new Date() }).where(eq(users.id, session.userId));
  return NextResponse.json({ success: true });
}
