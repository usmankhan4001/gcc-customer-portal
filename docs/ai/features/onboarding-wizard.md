# Feature: Onboarding wizard (registration)

**Slug**: onboarding-wizard   **Area**: [onboarding-and-leads](../modules/onboarding-and-leads.md)   **Status**: partial   **Spec**: docs/specs/030-customer-screens-onboarding-companies.md   **Last verified against code**: 2026-11-30

## What it does (3 sentences max)
A 3-step form at `/onboarding` creates or completes a client account, signs the client in and sends them to a safe `redirect` target (default `/dashboard`). It shows "Step X of 3" and keeps progress on the device. `/welcome` is a 3-slide introduction that links into it.

## Where it lives
- Pages / routes: `src/app/onboarding/page.tsx`, `src/app/welcome/page.tsx` (both public)
- API routes: `POST /api/onboarding/complete` (public; a session updates its own account)
- Components: `PhoneInputWithCountry`, `CountrySelect`
- lib modules: `src/lib/onboarding/wizard.ts` (choices, draft, validation), `persona.ts`, `events.ts`, `rate-limit.ts`
- DB tables / columns: `users`, `leads` (`converted_user_id`, `persona_tag`, `funnel_track`, `estimated_revenue_band`), system event `lead.onboarding_completed`
- Env vars / external services: PostHog and the welcome email, both optional

## Behavior and rules
- Draft: localStorage `gcc_onboarding_draft`; the password is never written; "Start over" clears it.
- 400: missing name, bad email, or a password shorter than 6.
- 409: without a session, an email or number that already has an account; also any unique-key clash. Never attach to an account by email or phone alone.
- 429: more than 20 new accounts an hour from one address (in memory, per server).
- 403: staff accounts.
- A session user's real phone number is never replaced by the unverified one typed here.
- Once the cookie is set, a failure to record lead data or the event is logged and registration still succeeds.
- A lead already linked to an account is left alone.

## Data flow
1. Client completes the three steps.
2. Route validates, then creates or updates the user and sets `gcc_session`.
3. The newest matching lead is linked and classified; goal, timeline, budget band, relocation and persona go into the event.

## Tests
`tests/customer-screens.test.ts`, `tests/auth-routes.test.ts`, `tests/live-auth-routes.test.ts`, `src/lib/persona.test.ts`. Not covered: the page itself in a browser.

## Protected-zone touchpoints
Issues a session through `lib/auth` (unchanged).

## Known gaps / extension points
- A new account can claim a phone number it does not own. When the real owner later signs in by WhatsApp code they land in that account, whose password someone else set. Needs a change in the auth area.
- Email is not verified.
