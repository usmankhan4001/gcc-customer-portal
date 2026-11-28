import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { getServerSession } from '@/lib/session';
import { db } from '@/lib/db';
import { companies } from '@/lib/db/schema';
import {
  calculateStatutoryDeadlines,
  getComplianceSummary,
} from '@/lib/compliance/stateful-calendar';
import { requireStaff } from '@/lib/staff/session';
import { canOnClient } from '@/lib/staff/roles';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  if (!id) {
    return NextResponse.json({ error: 'Company ID is required' }, { status: 400 });
  }

  const [company] = await db
    .select()
    .from(companies)
    .where(eq(companies.id, id))
    .limit(1);

  // The owner, or staff who may see this client (checked against the database, not the cookie).
  let allowed = company?.user_id === session.userId;
  if (company && !allowed) {
    const staff = await requireStaff();
    allowed = !!staff && canOnClient(staff.dbRole, 'clients.view', staff.userId, company.assigned_to);
  }
  if (!company || !allowed) {
    return NextResponse.json({ error: 'Company not found' }, { status: 404 });
  }

  const searchParams = request.nextUrl.searchParams;
  const referenceDateParam = searchParams.get('referenceDate') ?? undefined;
  const isVatParam = searchParams.get('isVatRegistered');
  const isVatRegistered = isVatParam !== null ? isVatParam === 'true' : undefined;

  // No real incorporation date means no deadlines; the record's creation date is not a substitute.
  const deadlines = company.incorporation_date
    ? calculateStatutoryDeadlines({
        jurisdiction: company.jurisdiction,
        incorporationDate: company.incorporation_date,
        fiscalYearEnd: company.fiscal_year_end ?? undefined,
        referenceDate: referenceDateParam,
        isVatRegistered,
      })
    : [];

  const summary = getComplianceSummary(deadlines);

  return NextResponse.json({
    companyId: company.id,
    companyName: company.company_name,
    jurisdiction: company.jurisdiction,
    deadlines,
    summary,
  });
}
