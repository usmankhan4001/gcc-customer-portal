'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { safeRedirectPath } from '@/lib/safe-redirect';
import { ArrowRight, ArrowLeft, CircleNotch } from '@phosphor-icons/react';
import PhoneInputWithCountry from '@/components/ui/PhoneInputWithCountry';
import CountrySelect from '@/components/ui/CountrySelect';
import {
  BUDGET_BANDS,
  DRAFT_KEY,
  EMPTY_DRAFT,
  TIMELINES,
  TOTAL_STEPS,
  profileError,
  readDraft,
  writeDraft,
  type OnboardingDraft,
} from '@/lib/onboarding/wizard';

const OBJECTIVES = [
  { value: 'company_registration', label: 'Register a New Company', desc: 'Full formation in UAE, Hong Kong, Singapore, Bahrain & more' },
  { value: 'tax_optimization', label: 'Tax Optimization / Relocation', desc: 'Legal tax planning and genuine physical relocation' },
  { value: 'banking_access', label: 'Open a Bank Account', desc: 'Applications for corporate and multi-currency accounts. The bank decides' },
  { value: 'bookkeeping', label: 'Bookkeeping & Tax Accounting', desc: 'I already have a company and need ongoing compliance support' },
  { value: 'privacy', label: 'Asset Protection & Privacy', desc: 'Holding structures and nominee directors. Banks and authorities still see you as the owner' },
  { value: 'exploring', label: 'Just Exploring Options', desc: 'Evaluating the best jurisdiction for my business model' },
];

const TITLES = ['Create your account', 'Your company goals', 'Password and contact'];
const LABEL = 'mb-2 block text-sm font-semibold text-[var(--text)]';

function OnboardingWizard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectTo = safeRedirectPath(searchParams?.get('redirect'));

  const [draft, setDraft] = useState<OnboardingDraft>(EMPTY_DRAFT);
  const [restored, setRestored] = useState(false);
  // Passwords stay in memory only: they are never part of the saved draft.
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const { step } = draft;
  const set = (patch: Partial<OnboardingDraft>) => setDraft((d) => ({ ...d, ...patch }));

  useEffect(() => {
    try {
      setDraft(readDraft(localStorage.getItem(DRAFT_KEY)));
    } catch {
      // storage blocked: the wizard works, it just does not remember
    }
    setRestored(true);
  }, []);

  useEffect(() => {
    if (!restored) return;
    try {
      localStorage.setItem(DRAFT_KEY, writeDraft(draft));
    } catch {
      // as above
    }
  }, [draft, restored]);

  const startOver = () => {
    setError('');
    setPassword('');
    setConfirmPassword('');
    setDraft(EMPTY_DRAFT);
  };

  const goTo = (next: number) => {
    setError('');
    set({ step: next });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (step < TOTAL_STEPS) {
      const invalid = step === 1 ? profileError(draft) : null;
      return invalid ? setError(invalid) : goTo(step + 1);
    }
    if (password.length < 6) return setError('Password must be at least 6 characters long.');
    if (password !== confirmPassword) return setError('Passwords do not match. Please check and try again.');

    setLoading(true);
    try {
      const res = await fetch('/api/onboarding/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...draft, step: undefined, password, phone: draft.phone.trim() || undefined }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        try {
          localStorage.removeItem(DRAFT_KEY);
        } catch {
          // nothing was saved
        }
        return router.push(redirectTo || '/dashboard');
      }
      setError(data?.error || 'Registration failed. Please try again.');
    } catch {
      setError('An error occurred during registration. Please try again.');
    }
    setLoading(false);
  };

  return (
    <main id="main-content" className="min-h-[100dvh] bg-[var(--bg)] flex flex-col p-4 sm:p-6">
      <div className="max-w-xl w-full mx-auto my-auto py-4">
        <p className="m-0 text-sm font-bold text-[var(--orange-text)]">
          Step {step} of {TOTAL_STEPS}
        </p>
        <h1 className="mt-1 mb-3 text-2xl font-bold">{TITLES[step - 1]}</h1>
        <div className="w-full bg-[var(--border)] h-1.5 rounded-full overflow-hidden mb-6" aria-hidden="true">
          <div className="bg-[var(--orange)] h-full transition-all duration-300" style={{ width: `${(step / TOTAL_STEPS) * 100}%` }} />
        </div>

        <form onSubmit={submit} noValidate className="space-y-4">
          {error && (
            <p role="alert" className="m-0 rounded-[var(--radius-sm)] border border-[var(--danger-border)] bg-[var(--danger-lt)] p-3 text-sm font-semibold text-[var(--text)]">
              {error}
            </p>
          )}

          {step === 1 && (
            <>
              <p className="m-0 text-sm text-[var(--text-secondary)]">We use these details for your documents, progress updates and notices.</p>
              <div className="field">
                <label htmlFor="ob-name">Full legal name, as on your passport</label>
                <input id="ob-name" type="text" autoComplete="name" value={draft.fullName} onChange={(e) => set({ fullName: e.target.value })} required />
              </div>
              <div className="field">
                <label htmlFor="ob-email">Email address</label>
                <input id="ob-email" type="email" autoComplete="email" value={draft.email} onChange={(e) => set({ email: e.target.value })} required />
              </div>
              <div className="field">
                <label htmlFor="ob-country">Country of tax residence</label>
                <CountrySelect id="ob-country" value={draft.countryOfResidence} onChange={(val) => set({ countryOfResidence: val })} />
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <fieldset className="m-0 border-0 p-0">
                <legend className={LABEL}>What is your main goal?</legend>
                <div className="grid gap-2">
                  {OBJECTIVES.map((item) => (
                    <label
                      key={item.value}
                      className={`flex cursor-pointer items-start gap-3 rounded-[var(--radius-sm)] border p-3 ${
                        draft.goal === item.value ? 'border-[var(--blue)] bg-[var(--blue-lt)]' : 'border-[var(--border)]'
                      }`}
                    >
                      <input type="radio" name="goal" value={item.value} checked={draft.goal === item.value} onChange={() => set({ goal: item.value })} className="mt-1 size-4 shrink-0" />
                      <span>
                        <span className="block text-sm font-bold">{item.label}</span>
                        <span className="block text-sm text-[var(--text-secondary)]">{item.desc}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="grid gap-x-3 sm:grid-cols-2">
                <div className="field">
                  <label htmlFor="ob-revenue">Estimated annual revenue</label>
                  <select id="ob-revenue" value={draft.budgetBand} onChange={(e) => set({ budgetBand: e.target.value })}>
                    {BUDGET_BANDS.map((b) => (
                      <option key={b.value} value={b.value}>{b.label}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="ob-timeline">When do you want to start?</label>
                  <select id="ob-timeline" value={draft.timeline} onChange={(e) => set({ timeline: e.target.value })}>
                    {TIMELINES.map((t) => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
                <input type="checkbox" checked={draft.wantsRelocation} onChange={(e) => set({ wantsRelocation: e.target.checked })} className="size-5 shrink-0" />
                I am interested in physical GCC residency visas and tax relocation
              </label>
            </>
          )}

          {step === 3 && (
            <>
              <p className="m-0 text-sm text-[var(--text-secondary)]">Set a password. A WhatsApp number is optional and used for updates about your documents.</p>
              <div className="field">
                <label htmlFor="ob-password">Password (at least 6 characters)</label>
                <input id="ob-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={loading} required />
              </div>
              <div className="field">
                <label htmlFor="ob-confirm">Confirm password</label>
                <input id="ob-confirm" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} disabled={loading} required />
              </div>
              <div>
                <label htmlFor="ob-whatsapp" className={LABEL}>WhatsApp number (optional)</label>
                <PhoneInputWithCountry id="ob-whatsapp" value={draft.phone} onChange={(val) => set({ phone: val })} disabled={loading} />
              </div>
            </>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-4">
            {step > 1 ? (
              <button type="button" className="btn btn-outline" onClick={() => goTo(step - 1)} disabled={loading}>
                <ArrowLeft aria-hidden="true" /> Back
              </button>
            ) : (
              <Link href="/auth" className="inline-flex min-h-11 items-center text-sm font-semibold underline">
                Already registered? Sign in
              </Link>
            )}
            <button type="submit" className="btn btn-primary ml-auto" disabled={loading}>
              {step < TOTAL_STEPS ? (
                <>Continue <ArrowRight aria-hidden="true" /></>
              ) : loading ? (
                <><CircleNotch aria-hidden="true" className="animate-spin" /> Creating account…</>
              ) : (
                'Create account'
              )}
            </button>
          </div>
        </form>

        {draft.fullName && (
          <p className="mt-3 mb-0 flex flex-wrap items-center gap-x-3 text-sm text-[var(--text-tertiary)]">
            Your answers are saved on this device, without your password.
            <button type="button" className="min-h-11 cursor-pointer underline" onClick={startOver} disabled={loading}>
              Start over
            </button>
          </p>
        )}

        <p className="mt-4 mb-0 text-center text-xs text-[var(--text-tertiary)]">
          Encrypted &bull; UAE Federal Decree-Law No. 45/2021 on Personal Data Protection.
        </p>
      </div>
    </main>
  );
}

export default function OnboardingPage() {
  return (
    <Suspense fallback={null}>
      <OnboardingWizard />
    </Suspense>
  );
}
