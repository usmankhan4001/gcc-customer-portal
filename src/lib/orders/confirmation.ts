/** What a client is told after paying: shared by the confirmation page and the confirmation email. */
import type { OrderDetails } from '@/lib/catalog/order';
import { formatTimeline, type QuoteLine } from '@/lib/catalog/quote';

/** orders.line_items: what was bought and agreed, as it stood at purchase. Older rows may lack any of it. */
export interface OrderSnapshot {
  lines: QuoteLine[];
  timeline: string | null;
  details: OrderDetails & { acceptedAt: string; termsVersion: string };
}

export const readSnapshot = (lineItems: unknown) => (lineItems ?? {}) as Partial<OrderSnapshot>;

export function packageTimeline(pkg: { timeline_min_days: number | null; timeline_max_days: number | null; timeline_note: string | null }): string | null {
  const range = formatTimeline(pkg.timeline_min_days, pkg.timeline_max_days);
  return range && pkg.timeline_note ? `${range} (${pkg.timeline_note.replace(/\.$/, '')})` : range;
}

export const NEXT_STEPS = [
  'Give us three company name options and the nature of your business. This is your first task on the dashboard.',
  'Upload your documents. The dashboard shows the status of each one.',
  'We review them. Filing starts once the required documents are accepted.',
];

export const timelineSentence = (timeline: string | null | undefined) =>
  timeline
    ? `Expected timeline: ${timeline}. The registry and any provider set their own processing times.`
    : 'Expected timeline: we will confirm it with you.';

export function confirmationMessage(companyName: string, timeline?: string | null): string {
  return [
    `Thank you. We have received your payment for ${companyName}.`,
    `What happens next:\n${NEXT_STEPS.map((step, i) => `${i + 1}. ${step}`).join('\n')}`,
    timelineSentence(timeline),
    'Your invoice and your application are on your dashboard.',
  ].join('\n\n');
}
