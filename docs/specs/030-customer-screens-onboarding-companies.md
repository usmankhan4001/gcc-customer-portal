# Spec: Customer screens, onboarding, dashboard and my companies

**Status**: in-progress
**Requested by**: owner (GitHub #4, #6, #24, #39 and five screen defects)
**Roadmap ref**: docs/versions/INDEX.md
**Protected files approved**: none
**Schema change**: no
**Depends on**: 023, 024, 026
**Touches (for parallel planning)**: onboarding, welcome, auth page (UI only), start flow, dashboard, vault page, services, profile, companies lib and import route, state screens
**Approval**: n/a

## Problem
Customer screens looked unfinished on phones, showed hardcoded values, mixed two button styles and showed only one company per client.

## Scope
- In: the five screen defects, onboarding gaps, dashboard and tracker polish, old styling, company switcher and import, retry of a failed payment.
- Out: auth, session, middleware, checkout and vault APIs; referrals; a revenue estimate card; scoping the account-wide notification inbox.

## Acceptance criteria
`[x]` has a vitest test. `[ ]` was checked only on static renders with sample data, or not at all.
- [ ] AC1: At 360px the order summary does not cover package details; only a slim total bar stays pinned.
- [x] AC2: The timeline note never reads "depending on Depends on".
- [ ] AC3: Sign-in shows a neutral placeholder.
- [ ] AC4: Home, welcome, sign-in, onboarding and order buttons use `.btn`.
- [ ] AC5: Those screens have 44px targets and labelled inputs.
- [x] AC6: Onboarding saves progress on the device, never the password.
- [ ] AC7: Onboarding shows "Step X of Y".
- [x] AC8: Onboarding refuses a short password and a taken email or number with a clear message, and records the answers.
- [x] AC9: Records are limited to the selected company (rules in `lib/companies/scope`).
- [x] AC10: "Bring your company" creates one `tasks` row of kind `import_review` and no company.
- [ ] AC11: Dashboard and services show only stored or catalog values.
- [x] AC12: A failed payment can be retried, through the order's own quote while it is unexpired.
- [ ] AC13: Service detail action does not overlap the phone tab bar.
- [ ] AC14: Error, loading, not-found, shared-link, lead gate and connect sheet use design tokens.

## Touches
- Schema changes (`src/lib/db/schema.ts`): no
- Routes / API: new `POST /api/companies/import`, new page `/dashboard/import-company`, changed `POST /api/onboarding/complete`
- Protected areas (see AGENTS.md "Human-approval zones"): none changed

## Test plan
- Unit (vitest): `tests/customer-screens.test.ts`, `src/lib/dashboard/pay-now.test.ts`
- Manual / route check: on staging after deploy, at 360px and 1280px, signed in with two companies.

## Rollout & risk
No migration of its own. Rollback is reverting the commits. Open: onboarding still stores an unverified phone number as a new account's sign-in number (needs an auth owner).
