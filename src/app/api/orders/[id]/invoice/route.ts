import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { companies, orders, users } from '@/lib/db/schema';
import { getServerSession } from '@/lib/session';
import { requireStaff } from '@/lib/staff/session';
import { canOnClient } from '@/lib/staff/roles';
import { recordAudit, type AuditActor } from '@/lib/staff/audit';
import { buildInvoice, renderInvoicePdf } from '@/lib/orders/invoice';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 });

/**
 * GET /api/orders/:id/invoice -> the PDF. Only the client who owns the order, or staff who may view that client
 * (so an Incorporation VA only for assigned clients, never the Marketing VA). Not found and not yours look the same.
 * Generated on request, never stored.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  if (!UUID.test(id)) return notFound();

  const [order] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
  if (!order) return notFound();

  let actor: AuditActor;
  if (order.user_id === session.userId) {
    actor = { userId: session.userId, name: null, role: 'client' };
  } else {
    // Role and disabled flag come from the database, not the cookie.
    const staff = await requireStaff();
    if (!staff) return notFound();
    const [company] = await db.select({ assigned_to: companies.assigned_to }).from(companies).where(eq(companies.id, order.company_id)).limit(1);
    if (!canOnClient(staff.dbRole, 'clients.view', staff.userId, company?.assigned_to)) return notFound();
    actor = staff;
  }
  if (order.payment_status !== 'paid') return NextResponse.json({ error: 'The invoice is available once the order is paid.' }, { status: 409 });

  const [client] = await db.select().from(users).where(eq(users.id, order.user_id)).limit(1);
  if (!client) return notFound();
  const invoice = buildInvoice(order, client);
  const pdf = await renderInvoicePdf(invoice);

  // Log first: if the log cannot be written, no document is issued.
  await recordAudit(db, { ...actor, name: actor.name ?? (actor.role === 'client' ? client.full_name : null) }, {
    action: 'invoice.downloaded',
    entityType: 'order',
    entityId: order.id,
    companyId: order.company_id,
    details: { number: invoice.number },
  });

  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${invoice.number}.pdf"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
