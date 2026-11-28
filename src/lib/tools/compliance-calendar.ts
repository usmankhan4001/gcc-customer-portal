export interface DeadlineRow {
  requirement: string;
  /** YYYY-MM-DD */
  date: string;
  deadlineLabel: string;
  status: 'Due soon' | 'Upcoming';
}

/** Adds months in UTC, clamping to the last day of the target month (Jan 31 + 1 = Feb 28/29). Invalid input returns an Invalid Date. */
export function addMonths(d: Date, months: number): Date {
  if (Number.isNaN(d.getTime())) return new Date(NaN);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return target;
}

// UAE corporate tax applies to financial years starting on or after this date.
const CT_FIRST_PERIOD_START = Date.UTC(2023, 5, 1);
// The 3-month registration window used here applies to companies formed from this date.
const CT_NEW_COMPANY_FROM = Date.UTC(2024, 2, 1);

/**
 * Next UAE dates on or after `today`.
 * shortcut: simplified, unverified rules with the financial year assumed to run 12 months from formation;
 * replace with verified per-jurisdiction rules and the company's real year end before relying on it.
 */
export function computeDeadlines(formation: Date, today: Date = new Date()): DeadlineRow[] {
  if (Number.isNaN(formation.getTime())) return [];
  const now = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());

  const row = (requirement: string, d: Date): DeadlineRow => ({
    requirement,
    date: d.toISOString().slice(0, 10),
    deadlineLabel: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }),
    status: d.getTime() - now <= 30 * 86_400_000 ? 'Due soon' : 'Upcoming',
  });

  let year = 1;
  while (addMonths(formation, 12 * year).getTime() < now) year++;
  const anniversary = addMonths(formation, 12 * year);

  let period = 1;
  while (
    addMonths(formation, 12 * (period - 1)).getTime() < CT_FIRST_PERIOD_START ||
    addMonths(formation, 12 * period + 9).getTime() < now
  ) period++;

  const rows = [
    row('Trade licence renewal (assumed yearly from formation)', anniversary),
    row('Financial year end (assumed)', anniversary),
    row('Corporate tax return and payment (9 months after year end)', addMonths(formation, 12 * period + 9)),
  ];

  const ctRegistration = addMonths(formation, 3);
  if (formation.getTime() >= CT_NEW_COMPANY_FROM && ctRegistration.getTime() >= now) {
    rows.push(row('Corporate tax registration', ctRegistration));
  }

  return rows.sort((a, b) => a.date.localeCompare(b.date));
}
