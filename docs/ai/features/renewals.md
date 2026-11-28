# Feature: Renewals

**Slug**: renewals   **Area**: [client-portal](../modules/client-portal.md)   **Status**: partial   **Last verified against code**: 2026-11-28

## What it does
Reminds clients about company renewals and lets staff see and chase them. Reminders run from a daily call to a protected route (setup: [docs/ops/REMINDERS.md](../../ops/REMINDERS.md)), which also covers missing documents, pending signatures and inactive clients. Super Admin and Operations record renewals on the client record. No renewal invoice or payment.

## Entry points
- `POST /api/cron/reminders` (`Authorization: Bearer CRON_SECRET`).
- `/admin/renewals?days=30|60|90`: staff list, scoped like the other client lists, with the reminder log.
- `POST /api/admin/renewals/:id/remind`: manual reminder, once per renewal per day, audited.
- `POST /api/admin/companies/:id/renewals` `{ type, dueDate }` and `PATCH /api/admin/renewals/:id` `{ status }` or `{ dueDate }` (`renewals.manage`); UI at `/admin/companies/:id?tab=renewals`.
- Client dashboard: "Renewal date" on the status card and the `#renewals` deadlines block.

## Files
- `src/lib/notify/due.ts` (date marks), `plan.ts` (which reminders are due), `run.ts` (load, record, deliver), `events.ts` (wording).
- `src/app/api/cron/reminders/route.ts`, `src/app/api/admin/renewals/[id]/remind/route.ts`.
- `src/app/admin/renewals/page.tsx`, `src/components/admin/RenewalRemindButton.tsx`, `src/lib/admin-ui/renewals.ts`.

## Business rules
- Marks: 90, 60, 30, 7 days before, due date, once when overdue; calendar days in UTC. Only the nearest mark is sent.
- Types: annual return, registered office, nominee, tax return; one per company, type and year. Staff set `upcoming`, `paid` or `renewed` by hand.
- Dedupe keys: `renewal:<id>:<due date>:<mark>` and `renewal:<id>:manual:<day>`. Moving a due date starts the marks again.
- Never sent for `paid` or `renewed` renewals, unpaid, archived, cancelled or refunded companies, or disabled accounts.

## Tests
`src/lib/notify/plan.test.ts`, `tests/reminders.test.ts`, `src/lib/admin-ui/renewals.test.ts`.

## Known gaps (need schema or other work)
- Nothing creates the next year's renewal; no fee is stored.
- The Renewals list has no tax return status or nominee renewal columns.
- No invoice amount or due date, so no invoice reminders; no payment from the list.
- Failed channels are not retried.
