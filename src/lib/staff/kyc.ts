import type { ClientMessage } from '@/lib/notify/events';

export function kycCompleteMessage(company: { id: string; name: string }, at: Date): ClientMessage {
  return {
    title: 'Identity check recorded',
    message: `We have recorded the identity check for ${company.name} as complete.`,
    type: 'success',
    category: 'kyc',
    link: `/dashboard?company=${company.id}`,
    channels: ['in_portal'],
    dedupeKey: `kyc-complete:${company.id}:${at.getTime()}`,
  };
}
