/** The estimated completion date staff keep for a company, and the one message a change sends. */

import type { ClientMessage } from '@/lib/notify/events';
import { parseRenewalDate } from './requests';
import { formatDate } from './ui';

const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

/** `value: null` clears the estimate. A new date cannot be in the past or more than five years out. */
export function parseEstimate(v: unknown, now: Date): { ok: true; value: Date | null } | { ok: false; error: string } {
  if (v === null || v === '') return { ok: true, value: null };
  const date = parseRenewalDate(v, now);
  if (!date || day(date)! < day(now)!) return { ok: false, error: 'Choose a date from today onwards.' };
  return { ok: true, value: date };
}

export const sameEstimate = (a: Date | null, b: Date | null) => day(a) === day(b);

export function estimateMessage(company: { id: string; name: string }, from: Date | null, to: Date | null, at: Date): ClientMessage {
  const was = from ? ` It was ${formatDate(from)}.` : '';
  return {
    title: to ? 'Estimated completion date updated' : 'Estimated completion date removed',
    message: to
      ? `The estimated completion date for ${company.name} is now ${formatDate(to)}.${was} This is an estimate and can change.`
      : `We have removed the estimated completion date for ${company.name}.${was}`,
    type: 'info',
    category: 'stage',
    link: `/dashboard?company=${company.id}`,
    channels: ['email', 'in_portal'],
    // The route sends only when the date really changes, so each change has its own key.
    dedupeKey: `estimate:${company.id}:${at.getTime()}`,
  };
}
