import { createHash, timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';
import { purgeQueuedFiles } from '@/lib/account/delete';
import { runReminders } from '@/lib/notify/run';
import { runTaskAlerts } from '@/lib/staff/task-alerts';

export const dynamic = 'force-dynamic';

// Hashing first gives equal lengths, so the comparison leaks nothing about the secret.
const digest = (s: string) => createHash('sha256').update(s).digest();

/** POST /api/cron/reminders  Authorization: Bearer <CRON_SECRET>. Call once a day (docs/ops/REMINDERS.md). */
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return NextResponse.json({ error: 'CRON_SECRET is not set' }, { status: 503 });
  if (!timingSafeEqual(digest(request.headers.get('authorization') ?? ''), digest(`Bearer ${secret}`))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const result = await runReminders();
    const taskAlerts = await runTaskAlerts();
    // Files of deleted accounts that are not gone yet.
    const fileDeletions = await purgeQueuedFiles();
    // A non-2xx status makes the scheduler report the run as failed.
    const failed = result.failed || taskAlerts.failed || fileDeletions.failed;
    return NextResponse.json({ ...result, taskAlerts, fileDeletions }, { status: failed ? 500 : 200 });
  } catch (error) {
    console.error('[cron/reminders] run failed', error);
    return NextResponse.json({ error: 'Reminder run failed' }, { status: 500 });
  }
}
