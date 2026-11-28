// Edge-safe (used by middleware). Staff sessions end after 30 idle minutes, and 12 hours after
// sign-in however busy. Client sessions are unchanged.
export const STAFF_IDLE_SECONDS = 30 * 60;
export const STAFF_MAX_SECONDS = 12 * 60 * 60;

/** When a staff session that signed in at `loginAt` and is active at `now` should expire (epoch seconds). */
export const staffExpiry = (loginAt: number, now: number) =>
  Math.min(now + STAFF_IDLE_SECONDS, loginAt + STAFF_MAX_SECONDS);
