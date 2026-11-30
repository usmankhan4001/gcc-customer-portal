/** Tells staff about a payment that needs a person: one task per problem, plus an email to those who handle money. */
import type { db } from '@/lib/db';
import { tasks } from '@/lib/db/schema';
import { emailOperations } from '@/lib/orders/screening-alert';

type Executor = Pick<typeof db, 'insert'>;

export interface PaymentAlert {
  title: string;
  link: string;
}

export interface PaymentProblem {
  /** Same key = same problem: a second event about it adds no task and sends no email. */
  key: string;
  title: string;
  notes: string;
  order: { company_id: string; user_id: string; order_type: string };
}

/** Records the task inside the caller's transaction. Pass the result to emailPaymentAlert after the commit. */
export async function raisePaymentTask(exec: Executor, { key, title, notes, order }: PaymentProblem): Promise<PaymentAlert | null> {
  const [task] = await exec
    .insert(tasks)
    .values({ kind: 'follow_up', title, notes, company_id: order.company_id, user_id: order.user_id, due_at: new Date(), dedupe_key: `billing:${key}` })
    .onConflictDoNothing({ target: tasks.dedupe_key })
    .returning({ id: tasks.id });
  const tab = order.order_type === 'renewal' ? '?tab=renewals' : '';
  return task ? { title, link: `/admin/companies/${order.company_id}${tab}` } : null;
}

/** The email names no client and no amount: the details stay in the admin. Never throws. */
export async function emailPaymentAlert(alert: PaymentAlert | null): Promise<void> {
  if (alert) await emailOperations(alert.title, 'A payment needs attention. Open the client record for the details.', alert.link);
}
