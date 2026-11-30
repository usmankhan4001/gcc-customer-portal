/**
 * "Bring your company": a client tells us about a company they already have. Nothing becomes a company record
 * until staff check it, so the request is only a staff task. Pure and client-safe.
 */

import { JURISDICTIONS } from '@/lib/jurisdictions';

export const IMPORT_DOCUMENTS = [
  { value: 'certificate_of_incorporation', label: 'Certificate of incorporation' },
  { value: 'trade_license', label: 'Trade licence or business registration' },
  { value: 'moa_aoa', label: 'Memorandum and articles' },
  { value: 'share_certificate', label: 'Share certificate' },
  { value: 'tax_certificate', label: 'Tax registration certificate' },
] as const;

export type ImportParse =
  | { ok: false; message: string }
  | { ok: true; title: string; notes: string; dedupe: string };

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
// Round trip so that 2025-02-31 is refused instead of rolling over into March.
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

export function parseCompanyImport(body: unknown, now = new Date()): ImportParse {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const fail = (message: string): ImportParse => ({ ok: false, message });

  const name = text(b.companyName);
  if (name.length < 2 || name.length > 120) return fail('Enter the company name.');
  const country = JURISDICTIONS.find((j) => j.id === b.jurisdiction);
  if (!country) return fail('Choose where the company is registered.');
  const registration = text(b.registrationNumber);
  // Letters and digits of any script, so the same number typed with other spacing is one request.
  const registrationKey = registration.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (!registrationKey || registration.length > 60) return fail('Enter the registration or licence number.');
  const incorporated = text(b.incorporationDate);
  if (incorporated && (!isDay(incorporated) || new Date(incorporated) > now)) return fail('Check the incorporation date.');
  const expiry = text(b.licenceExpiry);
  if (expiry && !isDay(expiry)) return fail('Check the licence expiry date.');
  const activity = text(b.businessActivity);
  if (activity.length < 10 || activity.length > 500) return fail('Describe what the company does in 10 to 500 characters.');
  const extra = text(b.notes);
  if (extra.length > 1000) return fail('Keep the notes under 1,000 characters.');
  const ticked: unknown[] = Array.isArray(b.documents) ? b.documents : [];
  const held = IMPORT_DOCUMENTS.filter((d) => ticked.includes(d.value));

  return {
    ok: true,
    title: `Review imported company: ${name}`,
    notes: [
      `Company name: ${name}`,
      `Registered in: ${country.name}`,
      `Registration or licence number: ${registration}`,
      `Incorporation date: ${incorporated || 'not given'}`,
      `Licence expiry: ${expiry || 'not given'}`,
      `Business activity: ${activity}`,
      `Documents the client says they hold: ${held.map((d) => d.label).join(', ') || 'none ticked'}`,
      ...(extra ? [`Client notes: ${extra}`] : []),
    ].join('\n'),
    dedupe: `${country.id}:${registrationKey}`,
  };
}
