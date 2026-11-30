import { NextResponse } from 'next/server';
import { refreshAppSession } from '@/lib/app-auth';

/** { refreshToken } -> a new pair. The token sent stops working. 401 means: sign in again. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { refreshToken?: unknown } | null;
  const tokens = await refreshAppSession(body?.refreshToken);
  if (!tokens) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  return NextResponse.json(tokens, { headers: { 'Cache-Control': 'no-store' } });
}
