import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { documentRequests } from '@/lib/db/schema';
import { loadChecklist } from '@/lib/catalog/load-checklist';
import { documentRequestMessage } from '@/lib/notify/events';
import { deliverClientMessage, queueClientMessage } from '@/lib/notify/send';
import { recordAudit } from '@/lib/staff/audit';
import { clientCompany } from '@/lib/staff/client';
import { parseDocumentRequest } from '@/lib/staff/requests';
import { requireStaff } from '@/lib/staff/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ id: string }> };

/** POST /api/admin/companies/:id/document-requests  { requirementKey? | label, note?, dueDate } */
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

  const result = await db.transaction(async (tx) => {
    const found = await clientCompany(tx, staff, id, 'documents.review');
    if (!found.ok) return found;
    const { company } = found;
    if (company.stage === 'cancelled' || company.stage === 'refunded') {
      return { ok: false as const, status: 409 as const, error: `This company is ${company.stage}.` };
    }
    const now = new Date();
    const parsed = parseDocumentRequest(body, await loadChecklist(tx, company), now);
    if (!parsed.ok) return { ok: false as const, status: 400 as const, error: parsed.error };
    const { key, label, note, dueDate } = parsed.value;

    const message = documentRequestMessage({ id, name: company.company_name }, { key, label, note, dueDate }, now);
    const delivery = await queueClientMessage(tx, company.user_id, message);
    if (!delivery) return { ok: false as const, status: 409 as const, error: 'This document was already requested today.' };

    // One row per document: asking again moves the due date and restarts the 3 and 7 day reminders.
    const fields = { label, note, due_date: dueDate, requested_by: staff.userId, requested_at: now };
    await tx
      .insert(documentRequests)
      .values({ company_id: id, requirement_key: key, ...fields })
      .onConflictDoUpdate({ target: [documentRequests.company_id, documentRequests.requirement_key], set: fields });
    await recordAudit(tx, staff, {
      action: 'document.requested',
      entityType: 'company',
      entityId: id,
      companyId: id,
      details: { label, dueDate: dueDate.toISOString().slice(0, 10), ...(note ? { note } : {}) },
    });
    return { ok: true as const, delivery };
  });

  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ delivery: await deliverClientMessage(result.delivery) });
}
