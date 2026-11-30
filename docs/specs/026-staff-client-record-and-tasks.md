# Spec: Staff client record, tasks, internal notes, failed messages, completion estimates

**Status**: in-progress
**Requested by**: owner (November requirements); GitHub issues #8, #40, #42
**Roadmap ref**: F3.3 Customer 360, F3.5 client timeline
**Protected files approved**: none
**Schema change**: yes
**Depends on**: the shared `tasks` table
**Touches (for parallel planning)**: `src/lib/db/schema.ts`, `src/lib/staff/`, `src/app/admin/`, `src/app/api/admin/`, `src/app/api/cron/reminders/route.ts`, one line in the client dashboard
**Approval**: not required (no protected files)

## Problem
Staff have no single page about a client, no tasks with an owner and a due date, nowhere to keep notes the client must not see, and no way to find messages that failed. Clients see stages but no expected date. The KYC review endpoint was a mock, and the Clients page showed sample data.

## Scope
- In: client record page; task screen, task routes and overdue alerts; internal notes; "Messages failed" card and list; one estimated completion date per company; staff record the official identity check result; removal of the mock endpoint and sample-data logic.
- Out (explicitly): lead score (no scoring data exists in this branch), per-stage estimates, WhatsApp estimate messages, resending or dismissing failed messages, editing or deleting notes, writing the unused `milestones` table.

## Acceptance criteria
- [ ] AC1 (#8): the mock `POST /api/admin/kyc/review` and the sample client data are gone; staff review documents on the existing queue and record the identity check result, which the client vault then shows.
- [ ] AC2 (#40): one page per client shows companies, orders, documents, milestones, messages, tasks, notes and timeline. No score is shown.
- [ ] AC3 (#40): a task has an owner and a due date; tasks of kinds booking, renewal_request and import_review appear on the task screen.
- [ ] AC4 (#40): an overdue task alerts one staff member at most once per day.
- [ ] AC5 (#40, roles): only staff reach these pages and routes; a VA sees only assigned clients; marketing sees no client data. (The issue says "admin only"; the later role model in `src/lib/staff/roles.ts` is applied.)
- [ ] AC6 (#42): staff set the estimated completion date; the client sees the estimate and the last update; a change notifies the client once, an unchanged date notifies nobody.
- [ ] AC7: internal notes are never visible to clients.
- [ ] AC8: the staff dashboard has a "Messages failed" card that leads to the failed messages.

## Touches
- Schema changes (`src/lib/db/schema.ts`): yes, additive. `companies.estimated_completion_at`, `companies.estimate_updated_at`, new table `client_notes`. The migration is generated after merge.
- Routes / API: `POST /api/admin/tasks`, `PATCH /api/admin/tasks/:id`, `POST /api/admin/clients/:id/notes`, `POST /api/admin/companies/:id/estimate`, `POST /api/admin/companies/:id/kyc`; pages `/admin/tasks`, `/admin/clients/:id`, `/admin/messages/failed`; removed `POST /api/admin/kyc/review`.
- Protected areas (see AGENTS.md "Human-approval zones"): none

## Test plan
- Unit (vitest): `tests/staff-record.test.ts`, `tests/reminders.test.ts`.
- Manual / route check (not done): open the three pages at 360px and desktop as Super Admin and as a VA; set an estimate and read it on the client dashboard.

## Rollout & risk
The migration adds two nullable columns and one table, so it is backward compatible. It must be applied before the new code runs. Rollback is a revert of the code; the added columns and table can stay. Any account-deletion code must also handle `client_notes` and `tasks` rows that reference users and companies.
