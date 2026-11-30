/** When a scheduled reminder is due. Pure date rules, no database. */

export const DAY_MS = 86_400_000;

const utcDay = (d: Date) => Math.floor(d.getTime() / DAY_MS);

/** Calendar days (UTC) from today to the due date: 0 = due today, negative = overdue. */
export function daysUntilDue(due: Date, now: Date): number {
  return utcDay(due) - utcDay(now);
}

export type RenewalMark = 90 | 60 | 30 | 15 | 7 | 0 | 'overdue';

/**
 * The one renewal reminder that applies today. A missed run (or a renewal added late) gets only the nearest
 * mark, never a backlog of older ones; the dedupe key makes each mark go out once.
 */
export function renewalMark(days: number): RenewalMark | null {
  if (days < 0) return 'overdue';
  return ([0, 7, 15, 30, 60, 90] as const).find((m) => days <= m) ?? null;
}

/** The latest follow-up whose full number of days has passed since `since`. `marks` must be ascending. */
export function followUpMark(since: Date, now: Date, marks: readonly number[]): number | null {
  const age = Math.floor((now.getTime() - since.getTime()) / DAY_MS);
  return marks.filter((m) => age >= m).at(-1) ?? null;
}
