/** Choices and saved progress of the /onboarding wizard. Client-safe: the page and its API route share it. */

export const GOALS = ['company_registration', 'tax_optimization', 'banking_access', 'bookkeeping', 'privacy', 'exploring'] as const;
export const TIMELINES = [
  { value: 'asap', label: 'Immediately (ASAP)' },
  { value: '1_3_months', label: 'Within 1 – 3 months' },
  { value: '3_6_months', label: 'In 3 – 6 months' },
  { value: 'exploring', label: 'Just researching for now' },
] as const;
export const BUDGET_BANDS = [
  { value: 'under_50k', label: 'Under $50k / yr', midpoint: 25000 },
  { value: '50k_150k', label: '$50k – $150k / yr', midpoint: 100000 },
  { value: '150k_500k', label: '$150k – $500k / yr', midpoint: 300000 },
  { value: 'over_500k', label: '$500k+ / yr', midpoint: 750000 },
] as const;
export const TOTAL_STEPS = 3;

/** What is kept on this device between visits. Passwords are deliberately not part of it. */
export const EMPTY_DRAFT = {
  step: 1,
  fullName: '',
  email: '',
  countryOfResidence: 'United Arab Emirates',
  goal: 'company_registration' as string,
  budgetBand: '50k_150k' as string,
  timeline: 'asap' as string,
  wantsRelocation: false,
  phone: '',
};
export type OnboardingDraft = typeof EMPTY_DRAFT;
export const DRAFT_KEY = 'gcc_onboarding_draft';

export const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => list.find((x) => x === v);

/** Step 1 is the only step with required answers. Returns what is wrong, or null. */
export function profileError(d: { fullName: string; email: string }): string | null {
  if (!d.fullName.trim()) return 'Please enter your full legal name.';
  if (!/^\S+@\S+\.\S+$/.test(d.email.trim())) return 'Please provide a valid email address.';
  return null;
}

/** Stored text to a draft that is safe to show. Anything missing or unexpected falls back to the empty value. */
export function readDraft(raw: string | null): OnboardingDraft {
  let saved: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (parsed && typeof parsed === 'object') saved = parsed as Record<string, unknown>;
  } catch {
    // unreadable: start again
  }
  const str = (key: 'fullName' | 'email' | 'countryOfResidence' | 'phone') =>
    typeof saved[key] === 'string' ? (saved[key] as string).slice(0, 200) : EMPTY_DRAFT[key];
  const draft: OnboardingDraft = {
    step: [1, 2, 3].includes(saved.step as number) ? (saved.step as number) : 1,
    fullName: str('fullName'),
    email: str('email'),
    countryOfResidence: str('countryOfResidence'),
    goal: oneOf(GOALS, saved.goal) ?? EMPTY_DRAFT.goal,
    budgetBand: oneOf(BUDGET_BANDS.map((b) => b.value), saved.budgetBand) ?? EMPTY_DRAFT.budgetBand,
    timeline: oneOf(TIMELINES.map((t) => t.value), saved.timeline) ?? EMPTY_DRAFT.timeline,
    wantsRelocation: saved.wantsRelocation === true,
    phone: str('phone'),
  };
  return profileError(draft) ? { ...draft, step: 1 } : draft;
}

/** Only the draft's own fields are written, so a stray password on the object can never be stored. */
export function writeDraft(d: OnboardingDraft): string {
  return JSON.stringify(Object.fromEntries(Object.keys(EMPTY_DRAFT).map((k) => [k, d[k as keyof OnboardingDraft]])));
}
