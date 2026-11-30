import { NextResponse } from 'next/server';
import { PLATFORMS, type Platform } from '@/lib/app-auth';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { getServerSession } from '@/lib/session';
import { recordSignal } from '@/lib/signals';

/** { platform } the browser or app reports it was installed. Works signed out, so it is rate limited. */
export async function POST(request: Request) {
  if (!rateLimit(`installed:${clientIp(request)}`, 10, 60 * 60 * 1000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }
  const body = (await request.json().catch(() => null)) as { platform?: unknown } | null;
  if (!PLATFORMS.includes(body?.platform as Platform)) {
    return NextResponse.json({ error: 'platform is required' }, { status: 400 });
  }
  const session = await getServerSession();
  await recordSignal('app.installed', session?.userId ?? null, body!.platform as string);
  // `recorded` is false when signed out, so the browser reports again once someone signs in.
  return NextResponse.json({ recorded: !!session });
}
