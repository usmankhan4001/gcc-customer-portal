import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canRemind, deliveryLabel, dueBadge, parseWindow } from './renewals';

const page = readFileSync(join(process.cwd(), 'src/app/admin/renewals/page.tsx'), 'utf8');

describe('parseWindow', () => {
  it.each([
    ['30', 30],
    ['60', 60],
    ['90', 90],
    ['45', null],
    ['', null],
    [undefined, null],
  ])('%s -> %s', (v, out) => expect(parseWindow(v)).toBe(out));
});

describe('dueBadge', () => {
  it.each([
    [-2, '2 days overdue', 'badge badge-danger'],
    [-1, '1 day overdue', 'badge badge-danger'],
    [0, 'Due today', 'badge badge-danger'],
    [1, '1 day left', 'badge badge-accent'],
    [30, '30 days left', 'badge badge-accent'],
    [31, '31 days left', 'badge badge-info'],
  ])('%d', (days, label, cls) => expect(dueBadge(days)).toEqual({ label, cls }));
});

describe('canRemind', () => {
  it.each([
    ['upcoming', 'active', 'documents_delivered', true],
    ['invoiced', 'onboarding', 'incorporated', true],
    ['overdue', 'suspended', 'documents_delivered', true],
    ['paid', 'active', 'documents_delivered', false],
    ['renewed', 'active', 'documents_delivered', false],
    ['upcoming', 'archived', 'documents_delivered', false],
    ['upcoming', 'lead', 'order_confirmed', false],
    ['upcoming', 'active', 'cancelled', false],
    ['upcoming', 'active', 'refunded', false],
  ])('%s %s %s -> %s', (r, c, s, out) => expect(canRemind(r, c, s)).toBe(out));
});

describe('deliveryLabel', () => {
  it('names each channel', () => expect(deliveryLabel('sent', null)).toBe('Email sent, WhatsApp not sent'));
});

describe('renewals page source', () => {
  it('uses the page skeleton with one h1 via PageHeader', () => {
    expect(page).toContain('<div className="wrap admin-page">');
    expect(page).toContain('<PageHeader');
    expect(page).not.toContain('<h1');
  });
  it.each(['bg-gray-', 'text-gray-', 'h-screen', 'overflow-hidden'])('has no %s', (s) =>
    expect(page).not.toContain(s),
  );
  it('has no hex colours', () => expect(page).not.toMatch(/#[0-9a-fA-F]{3,8}\b/));
  it('uses the CMS empty state and table classes', () => {
    expect(page).toContain('cl-empty');
    expect(page).toContain('admin-table');
    expect(page).toContain('admin-metrics-grid');
  });
  it('is scoped to the clients this person may see', () => expect(page).toContain('companyScope(staff)'));
});
