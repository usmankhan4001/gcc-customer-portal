/** Lead-scoring signals from the app and browser, in the events table. */
import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { events } from '@/lib/db/schema';
import { logSystemEvent } from '@/lib/events';

/** Once per signed-in user and platform (every time when anonymous). Never fails the request it rides on. */
export async function recordSignal(type: 'app.installed' | 'push.opted_in', userId: string | null, platform: string) {
  try {
    if (userId) {
      const [seen] = await db
        .select({ id: events.id })
        .from(events)
        .where(and(eq(events.user_id, userId), eq(events.event_type, type), sql`${events.payload}->>'platform' = ${platform}`))
        .limit(1);
      if (seen) return;
    }
    await logSystemEvent({ eventType: type, userId, payload: { platform } });
  } catch (error) {
    console.error(`[signals] could not record ${type}`, error);
  }
}
