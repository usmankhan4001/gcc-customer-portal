/**
 * Which scheduled reminders apply right now, from the notification table in the requirements. Pure: it gets
 * the rows and returns messages. Sending once is the job of each message's dedupe key (see run.ts).
 *
 * Not covered because no data supports it yet: KYC link expiry, invoice due dates, tax and annual return
 * deadlines (the rules are free text).
 */
import type { RenewalType } from '@/lib/admin-ui/renewals';
import { buildChecklist, type RequestRow, type RequirementRow, type UploadRow } from '@/lib/catalog/checklist';
import { COMPANY_STAGES, type AnyStage, type CompanyStage } from '@/lib/staff/stages';
import { followUpMark } from './due';
import {
  clientInactiveMessage,
  documentReminderMessage,
  renewalMessage,
  signatureReminderMessage,
  type ClientMessage,
} from './events';

export interface LiveCompany {
  id: string;
  userId: string;
  name: string;
  jurisdiction: string;
  packageKey: string | null;
  stage: AnyStage;
  stageChangedAt: Date;
  onHold: boolean;
  waitingOn: string | null;
}

export interface ReminderData {
  /** Paid, not archived, cancelled or refunded, with an active client account. */
  companies: LiveCompany[];
  /** Open renewals only (not paid or renewed). */
  renewals: { id: string; companyId: string; year: number; dueDate: Date; type?: RenewalType | null }[];
  requirements: (RequirementRow & { jurisdiction: string })[];
  /** When each company's formation order was paid: the moment the checklist documents were requested. */
  paid: { companyId: string; paidAt: Date | null }[];
  /** Active client uploads. */
  uploads: (UploadRow & { companyId: string | null; reviewedAt: Date | null })[];
  /** Documents staff asked for. */
  requests: (RequestRow & { company_id: string; requested_at: Date })[];
  /** Hold events from the audit log. */
  holds: { companyId: string | null; at: Date }[];
}

export interface DueReminder {
  userId: string;
  companyId: string;
  message: ClientMessage;
}

/** Documents are only chased before filing. */
const BEFORE_FILING: readonly string[] = COMPANY_STAGES.slice(0, COMPANY_STAGES.indexOf('filed_with_registry' satisfies CompanyStage));

export function planReminders(data: ReminderData, now: Date): DueReminder[] {
  const out: DueReminder[] = [];
  const byId = new Map(data.companies.map((c) => [c.id, c]));
  const add = (c: LiveCompany, message: ClientMessage | null) => {
    if (message) out.push({ userId: c.userId, companyId: c.id, message });
  };

  for (const r of data.renewals) {
    const c = byId.get(r.companyId);
    if (c) add(c, renewalMessage(r, c, now));
  }

  for (const c of data.companies) {
    const uploads = data.uploads.filter((u) => u.companyId === c.id);

    // Documents still missing, 3 and 7 days after the latest time they were asked for: payment or a rejection
    // (only before filing), or a request from staff (at any stage).
    const paidAt = data.paid.find((p) => p.companyId === c.id)?.paidAt;
    const asked = data.requests.filter((r) => r.company_id === c.id);
    const chased = !!c.packageKey && !!paidAt && BEFORE_FILING.includes(c.stage);
    if ((chased || asked.length) && c.stage !== 'cancelled' && c.stage !== 'refunded') {
      const requirements = c.packageKey ? data.requirements.filter((r) => r.jurisdiction === c.jurisdiction) : [];
      const requested = new Map<number, string[]>();
      for (const item of buildChecklist(c.packageKey ?? '', requirements, uploads, asked)) {
        if (!item.required || (item.status !== 'not_uploaded' && item.status !== 'rejected')) continue;
        const rejectedAt = item.status === 'rejected' ? uploads.find((u) => u.id === item.documentId)?.reviewedAt : null;
        const byStaff = asked.find((r) => r.requirement_key === item.key)?.requested_at;
        // A rejected answer to a request starts the clock again, whatever the stage.
        const listed = chased ? (item.status === 'rejected' ? rejectedAt : paidAt) : byStaff ? rejectedAt : null;
        const at = Math.max(listed?.getTime() ?? 0, byStaff?.getTime() ?? 0);
        if (at) requested.set(at, [...(requested.get(at) ?? []), item.label]);
      }
      for (const [time, labels] of requested) {
        const mark = followUpMark(new Date(time), now, [3, 7]);
        if (mark) add(c, documentReminderMessage(c, labels, new Date(time), mark));
      }
    }

    const waitingOnOthers = c.onHold && c.waitingOn !== 'client';
    if (c.stage === 'signatures_pending' && !waitingOnOthers && followUpMark(c.stageChangedAt, now, [2])) {
      add(c, signatureReminderMessage(c, c.stageChangedAt));
    }

    // On hold waiting on the client for 5 days, with nothing uploaded since the hold began.
    if (c.onHold && c.waitingOn === 'client' && c.stage !== 'documents_delivered') {
      const times = data.holds.filter((h) => h.companyId === c.id).map((h) => h.at.getTime());
      if (times.length) {
        const heldAt = new Date(Math.max(...times));
        const acted = uploads.some((u) => u.created_at > heldAt);
        if (!acted && followUpMark(heldAt, now, [5])) add(c, clientInactiveMessage(c, heldAt));
      }
    }
  }
  return out;
}
