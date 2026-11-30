# Feature: Client dashboard

**Slug**: client-dashboard   **Area**: [client-portal](../modules/client-portal.md)   **Status**: partial   **Spec**: docs/specs/030-customer-screens-onboarding-companies.md   **Last verified against code**: 2026-11-30

## What it does (3 sentences max)
`/dashboard` shows the selected company: facts, progress, requested documents, renewals, files, payments and updates. Every value comes from the database or the catalog; a block without data is hidden or shows an empty state. A client with no company is offered "Start a company" and "Bring your company".

## Where it lives
- Pages / routes: `src/app/(authenticated)/dashboard/page.tsx`
- API routes: none of its own (links to good-standing and invoice downloads; renewal payment button)
- Components: `CompanySwitcher`, `PipelineStepTracker`, `ProgressEstimate`, `CompanyDetailsTask`, `DocumentChecklist`, `RenewalPayments`, `PromoBanner`, `EmptyState`, `dash.module.css`
- lib modules: `lib/companies/*`, `lib/dashboard/pay-now.ts`, `lib/catalog/*`
- DB tables / columns: `users`, `companies`, `documents`, `orders`, `quotes`, `renewals`, `notifications`, `promo_banners`, `catalog_packages`, `tasks`
- Env vars / external services: none

## Behavior and rules
- Which records show: see [multi-company](multi-company.md).
- Documents: active only, with the locker's badge.
- Deadlines: open ones first, soonest first. "Renewal date" is the first open one, else the licence expiry.
- Payments: the order's own currency. "Pay now" for unpaid, "Try payment again" for failed. The link goes to the order's own unexpired quote (same order is reused), else `/checkout/<jurisdiction>`; a renewal goes to the renewal payments card.
- Progress: tracker, "Waiting on" when staff set it, then estimate and last update.

## Data flow
1. Selected company: `?company=`, then cookie `gcc_company`, then newest.
2. Rows are read for the signed-in user and filtered to that company.

## Tests
`tests/customer-screens.test.ts` (scoping), `src/lib/dashboard/pay-now.test.ts`. The page has no render test.

## Protected-zone touchpoints
Reads the session (`lib/session`).

## Known gaps / extension points
- No revenue or tax estimate: `ComplianceSnapshot` is not rendered anywhere and needs the owner's decision on the figures.
- No referral card until referrals work ([referrals](referrals.md)).
