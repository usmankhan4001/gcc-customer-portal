/** Checks on what the client types in during checkout and in the first dashboard task. Pure, so the rules are tested without a server. */
import { COUNTRIES } from '@/lib/countries';

export interface OrderDetails {
  legalName: string;
  email: string;
  whatsappNumber: string; // E.164, e.g. +85261234567
  countryOfResidence: string;
  businessActivity: string;
  inRestrictedIndustry: boolean;
  acceptedTerms: boolean;
}

export type DetailsResult = { ok: true; details: OrderDetails } | { ok: false; message: string };

/** Bump when the terms or engagement agreement text changes; stored with each acceptance so we know what was agreed. */
export const TERMS_VERSION = 'placeholder-2026-11';

export const termsUrl = () => process.env.NEXT_PUBLIC_TERMS_URL || 'https://gccstartup.com/terms';
/** Until the owner supplies the agreement, this points at a page that says it is a placeholder. */
export const engagementUrl = () => process.env.ENGAGEMENT_AGREEMENT_URL || '/legal/engagement-agreement';

const text = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');

/** A full international number such as "+852 6123 4567" as "+85261234567", or null. */
export function toE164(value: unknown): string | null {
  const compact = typeof value === 'string' ? value.replace(/[\s().-]/g, '') : '';
  return /^\+[1-9]\d{7,14}$/.test(compact) ? compact : null;
}

function activityProblem(activity: string): string | null {
  if (activity.length < 10) return 'Describe what the company will do, in a sentence or two.';
  if (activity.length > 500) return 'The business description is too long (500 characters at most).';
  return null;
}

export function parseOrderDetails(input: unknown): DetailsResult {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const no = (message: string): DetailsResult => ({ ok: false, message });

  const legalName = text(raw.legalName);
  if (legalName.length < 2 || legalName.length > 120) return no('Enter your full legal name, as on your passport.');

  const email = text(raw.email).toLowerCase();
  if (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return no('Enter a valid email address.');

  const whatsappNumber = toE164(raw.whatsappNumber);
  if (!whatsappNumber) return no('Enter your WhatsApp number with its country code.');

  const countryOfResidence = text(raw.countryOfResidence);
  if (!COUNTRIES.some((c) => c.name === countryOfResidence)) return no('Choose your country of residence.');

  const businessActivity = text(raw.businessActivity);
  const problem = activityProblem(businessActivity);
  if (problem) return no(problem);

  // The declaration must be answered either way; leaving it out is not "no".
  if (typeof raw.inRestrictedIndustry !== 'boolean') return no('Answer the restricted industries question.');
  if (raw.acceptedTerms !== true) return no('Accept the terms and the engagement agreement to continue.');

  return {
    ok: true,
    details: { legalName, email, whatsappNumber, countryOfResidence, businessActivity, inRestrictedIndustry: raw.inRestrictedIndustry, acceptedTerms: true },
  };
}

export type CompanyTaskResult =
  | { ok: true; names: string[]; businessActivity: string }
  | { ok: false; message: string };

/** The first dashboard task: three different company name options (first preferred) and the nature of business. */
export function parseCompanyTask(input: unknown): CompanyTaskResult {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const names = (Array.isArray(raw.companyNames) ? raw.companyNames : []).map(text).filter(Boolean);
  if (names.length !== 3) return { ok: false, message: 'Give three company name options.' };
  if (names.some((n) => n.length > 120)) return { ok: false, message: 'A company name is too long.' };
  if (new Set(names.map((n) => n.toLowerCase())).size !== 3) return { ok: false, message: 'The company names must be different from each other.' };

  const businessActivity = text(raw.businessActivity);
  const problem = activityProblem(businessActivity);
  return problem ? { ok: false, message: problem } : { ok: true, names, businessActivity };
}

/** Stages in which the client may still give or correct the company names: nothing has gone to the registry yet. */
const NAMES_OPEN_STAGES = ['order_confirmed', 'documents_under_review', 'kyc_pending'];

export const companyDetailsOpen = (company: { status: string; stage: string }) =>
  company.status !== 'lead' && NAMES_OPEN_STAGES.includes(company.stage);
