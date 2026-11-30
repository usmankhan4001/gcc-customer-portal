/** One audit row as a sentence a person can read. */

import { RENEWAL_STATUS_LABEL, renewalName, type RenewalType } from '@/lib/admin-ui/renewals';
import { formatMoney } from '@/lib/catalog/quote';
import { BANK_LABEL, formatDate, stageLabel, WAITING_LABEL } from './ui';

export function describeEvent(action: string, details: unknown): string {
  const x = (details ?? {}) as Record<string, unknown>;
  const date = (v: unknown) => (v ? formatDate(String(v)) : 'not set');
  const money = () => formatMoney(Number(x.amount), String(x.currency));
  switch (action) {
    case 'stage.changed':
      return `Stage ${stageLabel(String(x.from))} → ${stageLabel(String(x.to))}${x.reason ? ` (${x.reason})` : ''}`;
    case 'company.hold':
      return `Put on hold, waiting on ${WAITING_LABEL[String(x.waitingOn)] ?? x.waitingOn}: ${x.reason}`;
    case 'company.hold_released':
      return 'Hold released';
    case 'company.assigned':
      return x.to ? 'Assigned to a staff member' : 'Unassigned';
    case 'document.accepted':
      return `Accepted ${x.fileName}`;
    case 'document.rejected':
      return `Rejected ${x.fileName}: ${x.reason}`;
    case 'document.viewed':
      return `Viewed ${x.fileName}`;
    case 'document.requested':
      return `Requested "${x.label}" by ${formatDate(String(x.dueDate))}`;
    case 'message.sent':
      return `Message to the client: ${x.title}`;
    case 'renewal.added':
      return `Added ${renewalName(x.type as RenewalType)} due ${formatDate(String(x.dueDate))}`;
    case 'renewal.checkout_started':
      return `Client started a renewal payment of ${money()}`;
    case 'renewal.paid':
      return `Renewal ${x.year} paid online${x.nextDueDate ? `; next one recorded for ${formatDate(String(x.nextDueDate))}` : ''}`;
    case 'order.payment_failed':
      return x.kind === 'expired' ? 'Checkout expired unpaid' : `Payment failed${x.reason ? `: ${x.reason}` : ''}`;
    case 'order.refunded':
      return `Payment refunded: ${money()}`;
    case 'order.refund_noted':
      return `Refund of ${money()} noted; order status unchanged`;
    case 'document.share_revoked':
      return `Withdrew a share link for ${x.fileName}`;
    case 'document.expiry_set':
      return x.expiryDate ? `Set expiry date ${x.expiryDate} on ${x.fileName}` : `Cleared the expiry date on ${x.fileName}`;
    case 'document.renewal_requested':
      return `Asked us to renew ${x.fileName}`;
    case 'renewal.updated':
      if (x.fee !== undefined) return x.fee === null ? 'Renewal fee removed' : `Renewal fee set to ${formatMoney(Number(x.fee), 'usd')}`;
      return `Renewal changed from ${RENEWAL_STATUS_LABEL[String(x.from)] ?? x.from} to ${RENEWAL_STATUS_LABEL[String(x.to)] ?? x.to}`;
    case 'reminder.sent':
      return `Reminder to the client: ${x.title}`;
    case 'document.uploaded':
      return `Uploaded ${x.fileName}`;
    case 'document.downloaded':
      return `Downloaded ${x.fileName}`;
    case 'document.shared':
      return `Created a share link for ${x.fileName}`;
    case 'bank.stage_changed':
      return `Bank stage ${x.from ? BANK_LABEL[String(x.from)] : 'Not started'} → ${BANK_LABEL[String(x.to)]}${x.reason ? ` (${x.reason})` : ''}`;
    case 'bank.ownership_confirmed':
      return 'Confirmed bank ownership details match the verified identity';
    case 'bank.ops_review':
      return 'Recorded the Operations review before bank submission';
    case 'order.paid':
      return x.amount ? `Payment received: ${money()}` : 'Payment received';
    case 'order.terms_accepted':
      return `Client accepted the terms and engagement agreement (version ${x.termsVersion})`;
    case 'company.details_submitted':
      return `Client gave the company name options: ${(Array.isArray(x.names) ? x.names : []).join(', ')}`;
    case 'invoice.downloaded':
      return `Downloaded invoice ${x.number}`;
    case 'estimate.changed':
      return `Estimated completion date: ${date(x.from)} → ${date(x.to)}`;
    case 'company.kyc_completed':
      return `Recorded the official identity check as complete${x.reference ? ` (reference ${x.reference})` : ''}`;
    case 'company.kyc_reopened':
      return `Reopened the official identity check: ${x.reason}`;
    case 'company.kyc_reference_received':
      return `Identity check reference received: ${x.reference}`;
    case 'note.added':
      return 'Added an internal note';
    case 'task.created':
      return `Task added: ${x.title}`;
    case 'task.updated':
      return `Task changed: ${x.title}`;
    case 'task.completed':
      return `Task done: ${x.title}`;
    case 'task.reopened':
      return `Task reopened: ${x.title}`;
    default:
      return action;
  }
}
