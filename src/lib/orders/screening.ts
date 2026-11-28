/** Orders stopped by the restricted-industry declaration, waiting for a person to look at them. */

export const RESTRICTED = 'order.restricted_industry';
export const SCREENED = 'order.restricted_reviewed';

export interface ScreeningEvent {
  action: string;
  entityId: string; // the quote
  at: Date;
}

/** The latest stop per quote that nobody has marked as handled since. Newest first. */
export function pendingScreenings<T extends ScreeningEvent>(events: T[]): T[] {
  const latest = new Map<string, T>();
  for (const e of [...events].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    if (e.action === RESTRICTED) latest.set(e.entityId, e);
    else if (e.action === SCREENED) latest.delete(e.entityId);
  }
  return [...latest.values()].reverse();
}
