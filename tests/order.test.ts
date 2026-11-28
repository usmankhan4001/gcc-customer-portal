import { describe, expect, it } from 'vitest';
import { companyDetailsOpen, parseCompanyTask, parseOrderDetails, toE164 } from '../src/lib/catalog/order';
import { pickLeastLoaded } from '../src/lib/orders/assign';

const ok = {
  legalName: 'Ann Lee',
  email: 'Ann@Example.com',
  whatsappNumber: '+971 50 000 0000',
  countryOfResidence: 'United Arab Emirates',
  businessActivity: 'Consulting for online retailers',
  inRestrictedIndustry: false,
  acceptedTerms: true,
};

describe('parseOrderDetails', () => {
  it('accepts a complete order and tidies it', () => {
    const r = parseOrderDetails({ ...ok, legalName: '  Ann   Lee ' });
    expect(r).toMatchObject({ ok: true, details: { legalName: 'Ann Lee', email: 'ann@example.com', whatsappNumber: '+971500000000' } });
  });
  it.each([
    ['no legal name', { ...ok, legalName: ' ' }],
    ['a legal name that is too long', { ...ok, legalName: 'x'.repeat(121) }],
    ['a bad email', { ...ok, email: 'ann@' }],
    ['a number without a country code', { ...ok, whatsappNumber: '0500000000' }],
    ['an unknown country', { ...ok, countryOfResidence: 'Atlantis' }],
    ['a too-short description', { ...ok, businessActivity: 'shop' }],
    ['a too-long description', { ...ok, businessActivity: 'x'.repeat(501) }],
    ['restricted question left unanswered', { ...ok, inRestrictedIndustry: undefined }],
    ['restricted answered as a string', { ...ok, inRestrictedIndustry: 'no' }],
    ['terms not accepted', { ...ok, acceptedTerms: false }],
    ['terms sent as a string', { ...ok, acceptedTerms: 'true' }],
    ['nothing at all', null],
  ])('refuses %s', (_label, input) => {
    expect(parseOrderDetails(input)).toMatchObject({ ok: false });
  });
});

describe('toE164', () => {
  it('strips spaces and punctuation', () => expect(toE164('+852 (6123)-45.67')).toBe('+85261234567'));
  it.each(['97150000000', '+0501234567', '+12345', 'temp_1700000000000', '+9715000000000000', undefined])('refuses %s', (v) => {
    expect(toE164(v)).toBeNull();
  });
});

describe('first dashboard task', () => {
  const task = { companyNames: ['Acme Trading Ltd', ' Acme  Global Ltd ', 'Acme Labs Ltd'], businessActivity: 'Consulting for online retailers' };
  it('takes three names in order of preference', () => {
    expect(parseCompanyTask(task)).toMatchObject({ ok: true, names: ['Acme Trading Ltd', 'Acme Global Ltd', 'Acme Labs Ltd'] });
  });
  it.each([
    ['two names', { ...task, companyNames: ['A Ltd', 'B Ltd', ''] }],
    ['four names', { ...task, companyNames: ['A', 'B', 'C', 'D'] }],
    ['a repeated name', { ...task, companyNames: ['A Ltd', 'a ltd', 'C Ltd'] }],
    ['a name that is too long', { ...task, companyNames: ['x'.repeat(121), 'B', 'C'] }],
    ['no nature of business', { ...task, businessActivity: '' }],
    ['nothing at all', null],
  ])('refuses %s', (_label, input) => {
    expect(parseCompanyTask(input)).toMatchObject({ ok: false });
  });
  it('is open only after payment and before the name goes to the registry', () => {
    expect(companyDetailsOpen({ status: 'onboarding', stage: 'order_confirmed' })).toBe(true);
    expect(companyDetailsOpen({ status: 'lead', stage: 'order_confirmed' })).toBe(false);
    expect(companyDetailsOpen({ status: 'onboarding', stage: 'name_approved' })).toBe(false);
    expect(companyDetailsOpen({ status: 'onboarding', stage: 'cancelled' })).toBe(false);
  });
});

describe('pickLeastLoaded', () => {
  it('chooses the person with the fewest open applications', () => {
    expect(pickLeastLoaded([{ id: 'a', open: 5 }, { id: 'b', open: 2 }, { id: 'c', open: 9 }])).toBe('b');
  });
  it('breaks a tie by list order, so the choice is stable', () => {
    expect(pickLeastLoaded([{ id: 'a', open: 1 }, { id: 'b', open: 1 }])).toBe('a');
  });
  it('returns null when there is no one to assign to', () => {
    expect(pickLeastLoaded([])).toBeNull();
  });
});
