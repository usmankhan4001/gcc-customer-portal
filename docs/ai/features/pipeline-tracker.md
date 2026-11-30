# Feature: Pipeline tracker

**Slug**: pipeline-tracker   **Area**: [client-portal](../modules/client-portal.md)   **Status**: partial   **Spec**: docs/specs/030-customer-screens-onboarding-companies.md   **Last verified against code**: 2026-11-30

## What it does (3 sentences max)
Shows "Step X of Y" and every application stage for the selected company on `/dashboard`. The stage is `companies.stage`, which staff move. Cancelled and refunded applications show a sentence instead.

## Where it lives
- Pages / routes: dashboard "Application progress"
- API routes: none for the client
- Components: `PipelineStepTracker`, `ProgressEstimate`, `dash.module.css`
- lib modules: `src/lib/staff/stages.ts` (`COMPANY_STAGES`, `STAGE_LABEL`)
- DB tables / columns: `companies.stage`, `waiting_on`, `on_hold`, `stage_changed_at`, `estimated_completion_at`, `estimate_updated_at`
- Env vars / external services: none

## Behavior and rules
- Reaching the last stage shows it as done.
- Vertical below 900px, one row from 900px. The state of each step is also in screen-reader text; the current one has `aria-current="step"`.

## Data flow
Staff change the stage; the next dashboard load shows it.

## Tests
Stage rules: `tests/staff-stages.test.ts`. The component has no render test.

## Protected-zone touchpoints
None.

## Known gaps / extension points
The `milestones` table is not used.
