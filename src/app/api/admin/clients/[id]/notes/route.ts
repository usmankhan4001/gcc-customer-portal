import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { clientNotes } from '@/lib/db/schema';
import { recordAudit } from '@/lib/staff/audit';
import { visibleClient } from '@/lib/staff/client-record';
import { requireStaff } from '@/lib/staff/session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ id: string }> };

/** POST /api/admin/clients/:id/notes  { body, companyId? }: an internal note. Staff only; the client never sees it. */
export async function POST(request: NextRequest, { params }: Params) {
  const staff = await requireStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const input = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!input) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  const body = typeof input.body === 'string' ? input.body.trim() : '';
  if (!body || body.length > 3000) return NextResponse.json({ error: 'Write a note (up to 3,000 characters).' }, { status: 400 });
  const companyId = typeof input.companyId === 'string' && input.companyId ? input.companyId : null;

  const added = await db.transaction(async (tx) => {
    const found = await visibleClient(tx, staff, id);
    if (!found || (companyId && !found.companies.some((c) => c.id === companyId))) return false;
    await tx.insert(clientNotes).values({ user_id: id, company_id: companyId, author_id: staff.userId, author_name: staff.name, body });
    // The words stay out of the audit log; it records only that a note was written.
    await recordAudit(tx, staff, { action: 'note.added', entityType: 'user', entityId: id, companyId });
    return true;
  });

  if (!added) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ added: true });
}
