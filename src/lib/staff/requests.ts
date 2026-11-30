/** What staff type into the document request, message and renewal forms. Pure checks, no database. */

import { createHash } from 'node:crypto';
import { RENEWAL_TYPES, type RenewalType } from '@/lib/admin-ui/renewals';
import { parsePriceToCents } from '@/lib/catalog/admin';
import { CUSTOM_PREFIX, type ChecklistItem } from '@/lib/catalog/checklist';

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const no = (error: string) => ({ ok: false as const, error });

/** One line, trimmed: WhatsApp template parameters reject line breaks, tabs and runs of spaces. */
const oneLine = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');

const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

const YEAR_MS = 365 * 86_400_000;

/** `YYYY-MM-DD` as midnight UTC, or null for anything else (including dates like 31 February). */
function parseDay(v: unknown): Date | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v) ? d : null;
}

export interface DocumentRequest {
  key: string;
  label: string;
  note: string | null;
  dueDate: Date;
}

/** Either one item from the company's checklist (`requirementKey`) or a custom `label`, with a due date. */
export function parseDocumentRequest(body: Record<string, unknown>, checklist: ChecklistItem[], now: Date): Parsed<DocumentRequest> {
  const due = parseDay(body.dueDate);
  if (!due) return no('Choose a due date.');
  const today = new Date(now.toISOString().slice(0, 10));
  if (due < today || due.getTime() > today.getTime() + YEAR_MS) return no('The due date must be within the next year.');

  const picked = oneLine(body.requirementKey);
  let item: ChecklistItem | undefined;
  let label = oneLine(body.label);
  if (picked) {
    item = checklist.find((i) => i.key === picked);
    if (!item) return no('That document is not on this client\'s list.');
    label = item.label;
  } else {
    if (label.length < 3 || label.length > 80) return no('Name the document (3 to 80 characters).');
    // The same name asks for the same document again, whatever its capitals.
    item = checklist.find((i) => i.label.toLowerCase() === label.toLowerCase());
  }
  if (item && item.status !== 'not_uploaded' && item.status !== 'rejected') {
    return no('The client has already uploaded this. Review it, and reject it if a new copy is needed.');
  }
  const note = oneLine(body.note);
  if (note.length > 300) return no('Keep the note under 300 characters.');
  return {
    ok: true,
    value: { key: item?.key ?? `${CUSTOM_PREFIX}${hash(label.toLowerCase())}`, label: item?.label ?? label, note: note || null, dueDate: due },
  };
}

export interface StaffMessage {
  title: string;
  message: string;
  channels: ('email' | 'whatsapp' | 'in_portal')[];
  /** Fingerprint of the words, so a double click cannot send the same message twice. */
  fingerprint: string;
}

export function parseStaffMessage(body: Record<string, unknown>): Parsed<StaffMessage> {
  const title = oneLine(body.title);
  const message = oneLine(body.message);
  if (title.length < 3 || title.length > 80) return no('Give a subject (3 to 80 characters).');
  if (message.length < 5 || message.length > 600) return no('Write a message (5 to 600 characters).');
  const channels: StaffMessage['channels'] = ['in_portal'];
  if (body.email === true) channels.push('email');
  if (body.whatsapp === true) channels.push('whatsapp');
  if (channels.length === 1) return no('Choose email, WhatsApp or both.');
  return { ok: true, value: { title, message, channels, fingerprint: hash(`${title}\n${message}\n${channels.join(',')}`) } };
}

export function parseRenewalType(v: unknown): RenewalType | null {
  return RENEWAL_TYPES.find((t) => t === v) ?? null;
}

/** The renewal fee typed in dollars, as cents. Empty = not known yet. Stripe charges nothing under USD 0.50. */
export function parseRenewalFee(v: unknown): Parsed<number | null> {
  const p = parsePriceToCents(v);
  if (p.ok && p.value !== null && p.value < 50) return no('The fee must be at least USD 0.50. Leave it empty if it is not known.');
  return p;
}

/** A past date is allowed (an overdue renewal is real); a far-off one is almost always a typing mistake. */
export function parseRenewalDate(v: unknown, now: Date): Date | null {
  const d = parseDay(v);
  return d && Math.abs(d.getTime() - now.getTime()) <= 5 * YEAR_MS ? d : null;
}
