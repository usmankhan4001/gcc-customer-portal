import { NextResponse } from 'next/server';
import { signOutApp } from '@/lib/app-auth';

/** { refreshToken, pushToken? } revokes this app session (and stops push to the device). */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { refreshToken?: unknown; pushToken?: unknown } | null;
  if (!(await signOutApp(body?.refreshToken, body?.pushToken))) {
    return NextResponse.json({ error: 'A valid refreshToken is required' }, { status: 400 });
  }
  return NextResponse.json({ success: true });
}
