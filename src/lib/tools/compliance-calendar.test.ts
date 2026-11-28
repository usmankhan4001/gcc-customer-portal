import { describe, expect, it } from 'vitest';
import { addMonths, computeDeadlines } from './compliance-calendar';

const iso = (d: Date) => d.toISOString().slice(0, 10);

describe('addMonths (AC1, AC2, AC4)', () => {
  it.each([
    ['2026-01-31', 1, '2026-02-28'], // clamp to Feb end
    ['2024-01-31', 1, '2024-02-29'], // clamp to leap Feb end
    ['2026-08-31', 1, '2026-09-30'], // 30-day month
    ['2026-03-31', 3, '2026-06-30'],
    ['2026-12-15', 3, '2027-03-15'], // year rollover
    ['2026-11-30', 3, '2027-02-28'], // rollover and clamp
    ['2028-02-29', 12, '2029-02-28'], // leap day to non-leap year
    ['2026-03-15', 12, '2027-03-15'],
    ['2026-03-15', 0, '2026-03-15'],
    ['2026-03-28', 21, '2027-12-28'],
  ])('%s + %i months = %s', (start, months, expected) => {
    expect(iso(addMonths(new Date(start), months))).toBe(expected);
  });

  it('does not throw on an invalid date and returns an invalid date', () => {
    expect(() => addMonths(new Date('not-a-date'), 1)).not.toThrow();
    expect(Number.isNaN(addMonths(new Date('not-a-date'), 1).getTime())).toBe(true);
  });
});

describe('computeDeadlines', () => {
  const today = new Date('2026-11-28T15:00:00Z');
  const run = (formation: string) => computeDeadlines(new Date(formation), today);
  const dates = (formation: string) => Object.fromEntries(run(formation).map((r) => [r.requirement.split(' (')[0], r.date]));

  it('shows only dates from today onwards for an old company, with no registration row', () => {
    expect(dates('2019-06-15')).toEqual({
      'Corporate tax return and payment': '2027-03-15',
      'Trade licence renewal': '2027-06-15',
      'Financial year end': '2027-06-15',
    });
  });

  it.each(['2015-01-01', '2019-06-15', '2022-12-31', '2024-03-01', '2026-11-01', '2027-04-01'])(
    'formation %s: nothing in the past, sorted',
    (formation) => {
      const list = run(formation).map((r) => r.date);
      expect(list.every((d) => d >= '2026-11-28')).toBe(true);
      expect(list).toEqual([...list].sort());
    },
  );

  it('never uses a tax period that started before 1 June 2023', () => {
    // Asked in early 2024, periods starting June 2022 are skipped: first covered period starts June 2023.
    const rows = computeDeadlines(new Date('2019-06-01'), new Date('2024-01-01'));
    expect(rows.find((r) => r.requirement.startsWith('Corporate tax return'))?.date).toBe('2025-03-01');
  });

  it('shows registration for a new company and marks it due soon inside 30 days', () => {
    const reg = run('2026-09-15').find((r) => r.requirement === 'Corporate tax registration');
    expect(reg).toMatchObject({ date: '2026-12-15', status: 'Due soon', deadlineLabel: '15 Dec 2026' });
  });

  it('keeps a date that falls today', () => {
    expect(dates('2025-11-28')['Trade licence renewal']).toBe('2026-11-28');
  });

  it('lists no VAT or ESR rows', () => {
    expect(run('2026-09-15').some((r) => /VAT|ESR|Substance/.test(r.requirement))).toBe(false);
  });

  it('returns nothing for an invalid date', () => {
    expect(computeDeadlines(new Date('not-a-date'), today)).toEqual([]);
  });
});
