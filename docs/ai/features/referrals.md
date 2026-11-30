# Feature: Referrals

**Slug**: referrals   **Area**: [client-portal](../modules/client-portal.md)   **Status**: stub   **Spec**: docs/specs/030-customer-screens-onboarding-companies.md   **Last verified against code**: 2026-11-30

## What it does (3 sentences max)
Nothing visible. The dashboard card (which always showed zeros and a fixed "$0 Earned") was removed. Only the `referrals` table remains.

## Where it lives
- Pages / routes: none
- API routes: none
- Components: none
- lib modules: none
- DB tables / columns: `referrals`
- Env vars / external services: none

## Behavior and rules
None yet. Commission rules are an owner decision.

## Data flow
Nothing inserts or reads rows.

## Tests
None.

## Protected-zone touchpoints
Capturing a referral would touch onboarding; paying one would touch the Stripe webhook.

## Known gaps / extension points
Needs a stable referral code, capture of `?ref=`, status changes and a staff view before a card returns.
