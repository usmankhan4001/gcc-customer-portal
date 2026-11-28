import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { staffMessage } from '@/lib/notify/events';
import { deliverClientMessage, queueClientMessage } from '@/lib/notify/send';
import { recordAudit } from '@/lib/staff/audit';
import { clientCompany } from '@/lib/staff/client';
import { parseStaffMessage } from '@/lib/staff/requests';
import { requireStaff } from '@/lib/staff/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ id: string }> };

/** POST /api/admin/companies/:id/messages  { title, message, email: boolean, whatsapp: boolean } */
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
  const parsed = parseStaffMessage(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const result = await db.transaction(async (tx) => {
    const found = await clientCompany(tx, staff, id, 'messages.send');
    if (!found.ok) return found;
    const message = staffMessage(id, parsed.value, new Date());
    const delivery = await queueClientMessage(tx, found.company.user_id, message);
    if (!delivery) return { ok: false as const, status: 409 as const, error: 'This exact message was just sent.' };
    await recordAudit(tx, staff, {
      action: 'message.sent',
      entityType: 'company',
      entityId: id,
      companyId: id,
      details: { title: message.title, channels: message.channels, key: message.dedupeKey },
    });
    return { ok: true as const, delivery };
  });

  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  // The result of each channel goes back to the sender, which is also how a WhatsApp test send is read.
  return NextResponse.json({ delivery: await deliverClientMessage(result.delivery) });
}
