# Feature: Renewals

**Slug**: renewals   **Area**: [client-portal](../modules/client-portal.md)   **Status**: partial   **Last verified against code**: 2026-11-30

## What it does
Reminds clients about company renewals and lets staff see and chase them. Reminders run from a daily call to a protected route (setup: [docs/ops/REMINDERS.md](../../ops/REMINDERS.md)), which also covers missing documents, pending signatures and inactive clients. Super Admin and Operations record renewals on the client record; a Super Admin sets each fee. The client pays an open renewal with a fee from the dashboard through Stripe, and the webhook marks it paid and records next year's.

## Entry points
- `POST /api/cron/reminders` (`Authorization: Bearer CRON_SECRET`).
- `/admin/renewals?days=30|60|90`: staff list, scoped like the other client lists, with the reminder log.
- `POST /api/admin/renewals/:id/remind`: manual reminder, once per renewal per day, audited.
- `POST /api/admin/companies/:id/renewals` `{ type, dueDate, fee? }` and `PATCH /api/admin/renewals/:id` with one of `{ status }`, `{ dueDate }`, `{ fee }` (`renewals.manage`; a fee also needs `prices.edit`); UI at `/admin/companies/:id?tab=renewals`.
- `POST /api/renewals/:id/pay` (signed-in owner, no body): returns the Stripe checkout `url`. 401, 404 (not yours), 409 (no fee, closed, already paid, payment being confirmed), 502, 503 (Stripe not set).
- Client dashboard: "Renewal payments" card (`RenewalPayments`).
- Client dashboard: "Renewal date" on the status card and the `#renewals` deadlines block.

## Files
- `src/lib/notify/due.ts` (date marks), `plan.ts` (which reminders are due), `run.ts` (load, record, deliver), `events.ts` (wording).
- `src/app/api/cron/reminders/route.ts`, `src/app/api/admin/renewals/[id]/remind/route.ts`.
- `src/lib/billing/renewal.ts` (close a checkout, settle a payment), `alerts.ts` (staff task and email).
- `src/app/api/renewals/[id]/pay/route.ts`, `src/components/portal/RenewalPayments.tsx`, `PayRenewalButton.tsx`.
- `src/app/admin/renewals/page.tsx`, `src/components/admin/RenewalRemindButton.tsx`, `src/lib/admin-ui/renewals.ts`.

## Business rules
- Marks: 90, 60, 30, 15, 7 days before, due date, once when overdue; calendar days in UTC. Only the nearest mark is sent.
- Types: annual return, registered office, nominee, tax return; one per company, type and year. Staff can set `upcoming`, `paid` or `renewed` by hand; only a Stripe payment creates next year's row.
- The fee (`renewals.fee_cents`, USD) is entered by staff, never copied or guessed. No fee, no payment.
- Payment: order type `renewal`, status `invoiced`, amount from the stored fee. The previous checkout is closed before a new one, a fee change, or a manual paid/renewed.
- Next year's row: same company and type, due date plus one year (29 February becomes 28), only if none exists for that year.
- Failed, expired, declined and refunded payments: see [stripe-webhook](stripe-webhook.md). The renewal status is not moved by them.
- Dedupe keys: `renewal:<id>:<due date>:<mark>` and `renewal:<id>:manual:<day>`. Moving a due date starts the marks again.
- Never sent for `paid` or `renewed` renewals, unpaid, archived, cancelled or refunded companies, or disabled accounts.

## Tests
`src/lib/notify/plan.test.ts`, `tests/reminders.test.ts`, `tests/renewal-billing.test.ts`, `src/lib/admin-ui/renewals.test.ts`. Not covered: real Stripe, Postgres, the screens in a browser.

## Known gaps (need schema or other work)
- No default fees in the catalog; each renewal is priced by hand.
- No renewal terms are accepted at payment (no text supplied).
- The Renewals list has no tax return status or nominee renewal columns.
- No invoice reminders separate from the renewal reminders; staff cannot start a payment for a client.
- Failed channels are not retried.
