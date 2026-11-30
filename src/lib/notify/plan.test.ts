import { describe, expect, it } from 'vitest';
import { daysUntilDue, followUpMark, renewalMark } from './due';
import { renewalMessage } from './events';
import { planReminders, type LiveCompany, type ReminderData } from './plan';

const at = (iso: string) => new Date(iso);
const NOW = at('2026-11-28T06:00:00Z');
const daysAgo = (n: number, extraMs = 0) => new Date(NOW.getTime() - n * 86_400_000 + extraMs);

describe('daysUntilDue (calendar days, UTC)', () => {
  it.each([
    ['2026-11-28T00:00:00Z', 0], // due today, even though midnight has passed
    ['2026-11-28T23:59:59Z', 0],
    ['2026-11-29T00:00:00Z', 1],
    ['2026-11-27T23:59:59Z', -1],
    ['2027-02-26T00:00:00Z', 90],
  ])('%s -> %d', (due, days) => expect(daysUntilDue(at(due), NOW)).toBe(days));
});

describe('renewalMark boundaries', () => {
  it.each([
    [91, null],
    [90, 90],
    [61, 90],
    [60, 60],
    [31, 60],
    [30, 30],
    [16, 30],
    [15, 15],
    [8, 15],
    [7, 7],
    [1, 7],
    [0, 0],
    [-1, 'overdue'],
    [-400, 'overdue'],
  ])('%d days -> %s', (days, mark) => expect(renewalMark(days)).toBe(mark));
});

describe('followUpMark boundaries', () => {
  it.each([
    [daysAgo(3, 1), null], // one millisecond short of 3 days
    [daysAgo(3), 3],
    [daysAgo(7, 1), 3],
    [daysAgo(7), 7],
    [daysAgo(40), 7], // a long gap sends only the latest one
  ])('%s -> %s', (since, mark) => expect(followUpMark(since, NOW, [3, 7])).toBe(mark));
});

describe('renewalMessage', () => {
  const company = { id: 'c1', name: 'Acme' };
  const renewal = (due: string) => ({ id: 'r1', year: 2026, dueDate: at(due) });

  it('walks through every mark once as the date approaches', () => {
    const r = renewal('2027-03-01T00:00:00Z');
    const keys = new Set<string>();
    for (let t = at('2026-11-01T06:00:00Z').getTime(); t < at('2027-04-01T00:00:00Z').getTime(); t += 86_400_000) {
      const m = renewalMessage(r, company, new Date(t));
      if (m) keys.add(m.dedupeKey);
    }
    expect([...keys]).toEqual([90, 60, 30, 15, 7, 0, 'overdue'].map((m) => `renewal:r1:2027-03-01:${m}`));
  });

  it('says the real number of days, goes to all three channels and links to the renewal', () => {
    const m = renewalMessage(renewal('2027-01-12T00:00:00Z'), company, NOW)!;
    expect(m.title).toBe('Renewal due in 45 days');
    expect(m.dedupeKey).toBe('renewal:r1:2027-01-12:60');
    expect(m.channels).toEqual(['email', 'whatsapp', 'in_portal']);
    expect(m.link).toBe('/dashboard?company=c1#renewal-payments');
  });

  it('words the due date and overdue cases', () => {
    expect(renewalMessage(renewal('2026-11-28T00:00:00Z'), company, NOW)!.title).toBe('Renewal due today');
    expect(renewalMessage(renewal('2026-11-27T00:00:00Z'), company, NOW)!.message).toContain('is 1 day overdue');
  });

  it('has nothing scheduled beyond 90 days but can still be sent by hand, keyed by day', () => {
    const far = renewal('2027-06-01T00:00:00Z');
    expect(renewalMessage(far, company, NOW)).toBeNull();
    expect(renewalMessage(far, company, NOW, true)!.dedupeKey).toBe('renewal:r1:manual:2026-11-28');
  });

  it('starts again when the due date is moved', () => {
    const a = renewalMessage(renewal('2026-12-20T00:00:00Z'), company, NOW)!;
    const b = renewalMessage(renewal('2026-12-21T00:00:00Z'), company, NOW)!;
    expect(a.dedupeKey).not.toBe(b.dedupeKey);
  });
});

describe('planReminders', () => {
  const company = (over: Partial<LiveCompany> = {}): LiveCompany => ({
    id: 'c1',
    userId: 'u1',
    name: 'Acme',
    jurisdiction: 'hong-kong',
    packageKey: 'self_ubo',
    stage: 'order_confirmed',
    stageChangedAt: daysAgo(3),
    onHold: false,
    waitingOn: null,
    ...over,
  });
  const req = (key: string, required = true) => ({
    key,
    label: key,
    help: null,
    required,
    package_key: null,
    sort: 0,
    jurisdiction: 'hong-kong',
  });
  const upload = (key: string, review: 'uploaded' | 'accepted' | 'rejected', reviewedAt: Date | null = null, created = daysAgo(1)) => ({
    id: `d-${key}`,
    companyId: 'c1',
    requirement_key: key,
    review_status: review,
    rejection_reason: null,
    created_at: created,
    reviewedAt,
  });
  const data = (over: Partial<ReminderData> = {}): ReminderData => ({
    companies: [company()],
    renewals: [],
    requirements: [req('passport'), req('address'), req('optional', false), { ...req('uae-only'), jurisdiction: 'uae' }],
    paid: [{ companyId: 'c1', paidAt: daysAgo(3) }],
    uploads: [],
    requests: [],
    holds: [],
    ...over,
  });
  const messages = (d: ReminderData) => planReminders(d, NOW).map((r) => r.message);

  it('sends one reminder listing the required documents still missing after 3 days, by email and WhatsApp', () => {
    const [m, ...rest] = messages(data());
    expect(rest).toEqual([]);
    expect(m.message).toContain('address, passport.');
    expect(m.message).not.toContain('optional');
    expect(m.message).not.toContain('uae-only');
    expect(m.channels).toEqual(['email', 'whatsapp']);
    expect(m.dedupeKey).toBe(`doc-reminder:c1:${daysAgo(3).getTime()}:3`);
  });

  it('uses a new key at 7 days and sends nothing before 3', () => {
    expect(messages(data({ paid: [{ companyId: 'c1', paidAt: daysAgo(7) }] }))[0].dedupeKey).toMatch(/:7$/);
    expect(messages(data({ paid: [{ companyId: 'c1', paidAt: daysAgo(2) }] }))).toEqual([]);
  });

  it('stops chasing a document once it is uploaded', () => {
    expect(messages(data({ uploads: [upload('passport', 'uploaded'), upload('address', 'accepted')] }))).toEqual([]);
  });

  it('counts a rejected document from the rejection, not from payment', () => {
    const paid = [{ companyId: 'c1', paidAt: daysAgo(30) }];
    const rejected = (ago: number) => [upload('passport', 'accepted'), upload('address', 'rejected', daysAgo(ago))];
    expect(messages(data({ paid, uploads: rejected(2) }))).toEqual([]);
    expect(messages(data({ paid, uploads: rejected(3) })).map((m) => m.dedupeKey)).toEqual([
      `doc-reminder:c1:${daysAgo(3).getTime()}:3`,
    ]);
  });

  it.each<[string, Partial<ReminderData>]>([
    ['filed with the registry', { companies: [company({ stage: 'filed_with_registry' })] }],
    ['no package', { companies: [company({ packageKey: null })] }],
    ['no paid order', { paid: [] }],
    ['company not in the live list', { companies: [] }],
  ])('chases no documents when %s', (_n, over) => expect(messages(data(over))).toEqual([]));

  const signing = (over: Partial<LiveCompany> = {}) =>
    data({ requirements: [], companies: [company({ stage: 'signatures_pending', stageChangedAt: daysAgo(2), ...over })] });

  it('reminds about signatures after 2 days, once per signing request', () => {
    const [m] = messages(signing());
    expect(m.dedupeKey).toBe(`signature-reminder:c1:${daysAgo(2).getTime()}`);
    expect(m.channels).toEqual(['email', 'whatsapp']);
    expect(messages(signing({ stageChangedAt: daysAgo(2, 1) }))).toEqual([]);
    expect(messages(signing({ onHold: true, waitingOn: 'us' }))).toEqual([]);
  });

  const held = (over: Partial<ReminderData> = {}) =>
    data({
      requirements: [],
      companies: [company({ onHold: true, waitingOn: 'client' })],
      holds: [
        { companyId: 'c1', at: daysAgo(20) },
        { companyId: 'c1', at: daysAgo(5) },
      ],
      ...over,
    });

  it('emails an inactive client 5 days after the current hold began', () => {
    const [m] = messages(held());
    expect(m.channels).toEqual(['email']);
    expect(m.dedupeKey).toBe(`client-inactive:c1:${daysAgo(5).getTime()}`);
    expect(messages(held({ holds: [{ companyId: 'c1', at: daysAgo(4) }] }))).toEqual([]);
  });

  it('does not call a client inactive if they uploaded since the hold, or we are not waiting on them', () => {
    expect(messages(held({ uploads: [upload('passport', 'uploaded')] }))).toEqual([]);
    expect(messages(held({ companies: [company({ onHold: true, waitingOn: 'us' })] }))).toEqual([]);
  });

  it('addresses a renewal reminder to the company owner', () => {
    const d = data({ requirements: [], renewals: [{ id: 'r1', companyId: 'c1', year: 2027, dueDate: at('2026-12-05T00:00:00Z') }] });
    expect(planReminders(d, NOW)).toMatchObject([{ userId: 'u1', companyId: 'c1', message: { category: 'renewal' } }]);
  });
});
