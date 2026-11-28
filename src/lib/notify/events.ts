/**
 * What the client is told when something changes. One row per event, taken from the notification table in
 * the requirements (page 8). Wording is plain, makes no promise about outcomes, and every message links to
 * the exact item it is about.
 */

import { formatDate } from '@/lib/staff/ui';
import { daysUntilDue, renewalMark } from './due';

export type Channel = 'email' | 'whatsapp' | 'in_portal';

export interface ClientMessage {
  title: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'action_required';
  category: 'kyc' | 'payment' | 'document' | 'stage' | 'renewal';
  link: string;
  channels: Channel[];
  /** Same key = same moment; inserting it twice is a no-op, so the client is told once. */
  dedupeKey: string;
}

interface CompanyRef {
  id: string;
  name: string;
}

const dash = (companyId: string, tab = '') => `/dashboard?company=${companyId}${tab ? `#${tab}` : ''}`;

/** Stage change -> the message for it. Every stage gets at least the in-portal update (the tracker moves). */
export function stageMessage(to: string, company: CompanyRef, movedAt: Date): ClientMessage | null {
  const key = (suffix: string) => `stage:${company.id}:${suffix}:${movedAt.getTime()}`;
  const n = company.name;
  switch (to) {
    case 'order_confirmed':
      return {
        title: 'Payment received',
        message: `Thank you. We have received your payment for ${n}. Your next step is to upload your documents and give us three name options.`,
        type: 'success',
        category: 'payment',
        link: dash(company.id),
        channels: ['email', 'in_portal'],
        dedupeKey: key(to),
      };
    case 'documents_under_review':
      return {
        title: 'We are reviewing your documents',
        message: `Your documents for ${n} are being checked. We will tell you if anything needs to be replaced.`,
        type: 'info',
        category: 'stage',
        link: dash(company.id, 'documents'),
        channels: ['in_portal'],
        dedupeKey: key(to),
      };
    case 'kyc_pending':
      return {
        title: 'Identity check needed',
        message: `Please complete the live identity check for ${n} on your phone. The link shows when it expires.`,
        type: 'action_required',
        category: 'kyc',
        link: dash(company.id),
        channels: ['email', 'whatsapp', 'in_portal'],
        dedupeKey: key(to),
      };
    case 'name_approved':
      return {
        title: 'Company name approved',
        message: `The name for ${n} has been approved.`,
        type: 'success',
        category: 'stage',
        link: dash(company.id),
        channels: ['in_portal'],
        dedupeKey: key(to),
      };
    case 'signatures_pending':
      return {
        title: 'Signatures needed',
        message: `Documents for ${n} are ready for you to sign. Open the portal and choose Sign now.`,
        type: 'action_required',
        category: 'stage',
        link: dash(company.id),
        channels: ['email', 'whatsapp', 'in_portal'],
        dedupeKey: key(to),
      };
    case 'filed_with_registry':
      return {
        title: 'Filed with the registry',
        message: `We have filed ${n} with the registry. The registry decides how long it takes, and we will update you when there is news.`,
        type: 'info',
        category: 'stage',
        link: dash(company.id),
        channels: ['in_portal'],
        dedupeKey: key(to),
      };
    case 'incorporated':
      return {
        title: 'Your company is incorporated',
        message: `${n} is now registered. We are preparing your documents.`,
        type: 'success',
        category: 'stage',
        link: dash(company.id),
        channels: ['email', 'whatsapp', 'in_portal'],
        dedupeKey: key(to),
      };
    case 'documents_delivered':
      return {
        title: 'Your documents are ready',
        message: `The registration documents for ${n} are in your vault, ready to download.`,
        type: 'success',
        category: 'stage',
        link: '/vault',
        channels: ['email', 'whatsapp', 'in_portal'],
        dedupeKey: key(to),
      };
    case 'cancelled':
      return {
        title: 'Your application was cancelled',
        message: `The application for ${n} has been cancelled. Contact support if you have questions.`,
        type: 'warning',
        category: 'stage',
        link: '/support',
        channels: ['email', 'in_portal'],
        dedupeKey: key(to),
      };
    case 'refunded':
      return {
        title: 'Your payment was refunded',
        message: `The payment for ${n} has been refunded.`,
        type: 'info',
        category: 'payment',
        link: '/dashboard',
        channels: ['email', 'in_portal'],
        dedupeKey: key(to),
      };
    default:
      return null;
  }
}

export function documentRejectedMessage(company: CompanyRef, docLabel: string, reason: string, documentId: string, at: Date): ClientMessage {
  return {
    title: 'A document needs replacing',
    message: `${docLabel} for ${company.name} was not accepted: ${reason}. You can upload a new copy now.`,
    type: 'action_required',
    category: 'document',
    link: `/dashboard?company=${company.id}#documents`,
    channels: ['email', 'whatsapp', 'in_portal'],
    dedupeKey: `doc-rejected:${documentId}:${at.getTime()}`,
  };
}

const plural = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

/**
 * Renewal reminder. The scheduled one is keyed by the mark (90, 60, 30, 7, due, overdue) and the due date, so a
 * moved date starts again; a manual one is keyed by the day, so a double click cannot send twice.
 * Null when nothing is scheduled yet (more than 90 days away).
 */
export function renewalMessage(
  renewal: { id: string; year: number; dueDate: Date },
  company: CompanyRef,
  now: Date,
  manual = false,
): ClientMessage | null {
  const days = daysUntilDue(renewal.dueDate, now);
  const mark = renewalMark(days);
  if (!manual && mark === null) return null;
  const on = formatDate(renewal.dueDate);
  const [title, when] =
    days < 0
      ? ['Renewal overdue', `was due on ${on} and is ${plural(-days)} overdue`]
      : days === 0
        ? ['Renewal due today', `is due today, ${on}`]
        : [`Renewal due in ${plural(days)}`, `is due on ${on}, in ${plural(days)}`];
  return {
    title,
    message: `The ${renewal.year} renewal for ${company.name} ${when}. Open the portal for details, or contact support.`,
    type: days < 0 ? 'warning' : 'action_required',
    category: 'renewal',
    link: dash(company.id, 'renewals'),
    channels: ['email', 'whatsapp', 'in_portal'],
    dedupeKey: manual
      ? `renewal:${renewal.id}:manual:${now.toISOString().slice(0, 10)}`
      : `renewal:${renewal.id}:${renewal.dueDate.toISOString().slice(0, 10)}:${mark}`,
  };
}

/** One reminder for everything requested at the same moment (at payment, or by one rejection). */
export function documentReminderMessage(company: CompanyRef, labels: string[], requestedAt: Date, mark: number): ClientMessage {
  return {
    title: 'Documents still needed',
    message: `We are still waiting for these documents for ${company.name}: ${labels.join(', ')}. Please upload them so we can continue your application.`,
    type: 'action_required',
    category: 'document',
    link: dash(company.id, 'documents'),
    channels: ['email', 'whatsapp'],
    dedupeKey: `doc-reminder:${company.id}:${requestedAt.getTime()}:${mark}`,
  };
}

export function signatureReminderMessage(company: CompanyRef, requestedAt: Date): ClientMessage {
  return {
    title: 'Reminder: signatures needed',
    message: `Documents for ${company.name} are still waiting for your signature. Please use the signing link we sent you. If you have already signed, you can ignore this message.`,
    type: 'action_required',
    category: 'stage',
    link: dash(company.id),
    channels: ['email', 'whatsapp'],
    dedupeKey: `signature-reminder:${company.id}:${requestedAt.getTime()}`,
  };
}

/** The staff hold reason is deliberately left out: it is an internal note. */
export function clientInactiveMessage(company: CompanyRef, heldAt: Date): ClientMessage {
  return {
    title: 'We are waiting for you',
    message: `Your application for ${company.name} is on hold until we hear from you. Open the portal to see what is needed, or contact support.`,
    type: 'action_required',
    category: 'stage',
    link: dash(company.id),
    channels: ['email'],
    dedupeKey: `client-inactive:${company.id}:${heldAt.getTime()}`,
  };
}

/** Bank track updates (stage names from src/lib/staff/stages.ts BANK_STAGES). */
export function bankMessage(to: string, company: CompanyRef, movedAt: Date): ClientMessage | null {
  const key = `bank:${company.id}:${to}:${movedAt.getTime()}`;
  const link = dash(company.id);
  switch (to) {
    case 'submitted_to_provider':
      return { title: 'Bank application submitted', message: `Your bank application for ${company.name} is now in progress. The provider decides whether to approve it.`, type: 'info', category: 'stage', link, channels: ['in_portal'], dedupeKey: key };
    case 'provider_kyc_required':
      return { title: 'The bank needs to verify you', message: `The bank provider needs you to complete its own identity check for ${company.name}. Open the link in the portal.`, type: 'action_required', category: 'kyc', link, channels: ['email', 'whatsapp'], dedupeKey: key };
    case 'access_handed_over':
      return { title: 'Your bank account is ready', message: `Access to the ${company.name} bank account has been sent to your email address.`, type: 'success', category: 'stage', link, channels: ['email', 'whatsapp', 'in_portal'], dedupeKey: key };
    default:
      return null;
  }
}
