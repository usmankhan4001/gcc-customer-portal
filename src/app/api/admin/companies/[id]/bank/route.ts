import { NextRequest, NextResponse } from 'next/server';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { auditEvents, companies } from '@/lib/db/schema';
import { requireStaff } from '@/lib/staff/session';
import { recordAudit } from '@/lib/staff/audit';
import { can, canOnClient } from '@/lib/staff/roles';
import { bankMessage } from '@/lib/notify/events';
import { deliverClientMessage, queueClientMessage } from '@/lib/notify/send';
import { BANK_STAGES, validateBankMove, type BankStage } from '@/lib/staff/stages';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALL_STAGES: readonly string[] = [...BANK_STAGES, 'rejected'];
/** The two Operations checks needed before Submitted to provider, and the audit action that records each. */
const CHECKS = { ownership: 'bank.ownership_confirmed', ubo_review: 'bank.ops_review' } as const;

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/admin/companies/:id/bank
 *   { action: 'move', to, reason? }
 *   { action: 'confirm', check: 'ownership' | 'ubo_review' }   (Operations or Super Admin)
 */
export async function POST(request: NextRequest, { params }: Params) {
  const staff = await requireStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }
  const check = body.check === 'ownership' || body.check === 'ubo_review' ? body.check : null;
  const to = typeof body.to === 'string' && ALL_STAGES.includes(body.to) ? (body.to as BankStage) : null;
  if (!(body.action === 'confirm' && check) && !(body.action === 'move' && to)) {
    return NextResponse.json({ error: 'Choose a bank stage or a check.' }, { status: 400 });
  }
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';

  const result = await db.transaction(async (tx) => {
    const [company] = await tx.select().from(companies).where(eq(companies.id, id)).for('update').limit(1);
    if (!company || !canOnClient(staff.dbRole, 'clients.view', staff.userId, company.assigned_to)) {
      return { status: 404 as const, error: 'Not found' };
    }
    if (company.stage === 'cancelled' || company.stage === 'refunded') {
      return { status: 409 as const, error: `This company is ${company.stage}.` };
    }

    if (check) {
      if (!can(staff.dbRole, 'bank.confirm')) return { status: 403 as const, error: 'Only Operations can record this check.' };
      if (company.bank_stage !== 'prepared') {
        return { status: 409 as const, error: 'Record this check while the application is at Prepared.' };
      }
      await recordAudit(tx, staff, { action: CHECKS[check], entityType: 'company', entityId: id, companyId: id });
      return { status: 200 as const, stage: company.bank_stage, delivery: null };
    }

    if (!canOnClient(staff.dbRole, 'stage.change', staff.userId, company.assigned_to)) {
      return { status: 403 as const, error: 'You cannot change the bank stage.' };
    }
    // The checks live in the audit log (there is no column for them) and count only for the next move:
    // any stage change afterwards means Operations has to look again.
    const events = await tx
      .select({ action: auditEvents.action, at: auditEvents.created_at })
      .from(auditEvents)
      .where(and(eq(auditEvents.company_id, id), inArray(auditEvents.action, ['bank.stage_changed', ...Object.values(CHECKS)])));
    const lastMove = Math.max(0, ...events.filter((e) => e.action === 'bank.stage_changed').map((e) => e.at.getTime()));
    const done = (action: string) => events.some((e) => e.action === action && e.at.getTime() > lastMove);

    const from = company.bank_stage as BankStage | null;
    const verdict = validateBankMove({
      role: staff.dbRole,
      from,
      to: to!,
      reason,
      opsConfirmed: done(CHECKS.ownership),
      hireAUbo: company.package_key === 'hire_ubo',
      opsReviewDone: done(CHECKS.ubo_review),
    });
    if (!verdict.ok) return { status: 409 as const, error: verdict.message, code: verdict.code };

    const now = new Date();
    await tx
      .update(companies)
      .set({ bank_stage: to, bank_rejection_reason: to === 'rejected' ? reason : null, updated_at: now })
      .where(eq(companies.id, id));
    await recordAudit(tx, staff, {
      action: 'bank.stage_changed',
      entityType: 'company',
      entityId: id,
      companyId: id,
      details: { from, to, ...(reason ? { reason } : {}) },
    });
    // Correcting a stage backwards is not news to the client. A message commits with the change it reports.
    const news = to === 'rejected' || BANK_STAGES.indexOf(to!) > (from ? BANK_STAGES.indexOf(from as (typeof BANK_STAGES)[number]) : -1);
    const message = news ? bankMessage(to!, { id, name: company.company_name }, now, reason) : null;
    return { status: 200 as const, stage: to, delivery: message ? await queueClientMessage(tx, company.user_id, message) : null };
  });

  if (result.status === 200) {
    if (result.delivery) await deliverClientMessage(result.delivery);
    return NextResponse.json({ stage: result.stage });
  }
  return NextResponse.json({ error: result.error, code: 'code' in result ? result.code : undefined }, { status: result.status });
}
