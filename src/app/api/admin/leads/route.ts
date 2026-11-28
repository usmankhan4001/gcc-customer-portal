import { NextResponse } from 'next/server';
import { desc } from 'drizzle-orm';
import { db } from '@/lib/db';
import { leads } from '@/lib/db/schema';
import { requireStaff } from '@/lib/staff/session';
import { can } from '@/lib/staff/roles';

export async function GET() {
  const staff = await requireStaff();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!can(staff.dbRole, 'reports.view')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const rows = await db.select().from(leads).orderBy(desc(leads.created_at)).limit(200);
  if (can(staff.dbRole, 'clients.view')) return NextResponse.json({ leads: rows });

  // Roles without client access (Marketing VA) get the campaign report: where leads came from, not who they are.
  return NextResponse.json({
    leads: rows.map((r) => ({
      id: r.id,
      source_tool: r.source_tool,
      persona_tag: r.persona_tag,
      estimated_revenue_band: r.estimated_revenue_band,
      industry_risk_tier: r.industry_risk_tier,
      primary_interest_jurisdiction: r.primary_interest_jurisdiction,
      funnel_track: r.funnel_track,
      created_at: r.created_at,
      email: null,
      whatsapp_number: null,
      converted_user_id: null,
    })),
  });
}
