import { NextResponse } from 'next/server';
import { listAppDevices } from '@/lib/app-auth';
import { getServerSession } from '@/lib/session';

/** The signed-in person's own app sessions. */
export async function GET() {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ devices: await listAppDevices(session.userId) }, { headers: { 'Cache-Control': 'no-store' } });
}
