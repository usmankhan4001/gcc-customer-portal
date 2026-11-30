# Feature: Staff client record, tasks and estimates

**Slug**: staff-client-record   **Area**: [admin-operations](../modules/admin-operations.md)   **Spec**: docs/specs/026-staff-client-record-and-tasks.md   **Status**: partial (not checked in a browser or against a real database)   **Last verified against code**: 2026-11-30

## What it does
Staff get one page per client, tasks with owners and due dates, overdue alerts, internal notes and a list of failed messages. Staff set an estimated completion date per company, and the client sees it with the last update.

## Where it lives
- Pages: `/admin/clients/:id`, `/admin/tasks`, `/admin/messages/failed`, cards on `/admin/companies/:id` and `/admin/dashboard`.
- API routes (staff session): `POST /api/admin/tasks`, `PATCH /api/admin/tasks/:id`, `POST /api/admin/clients/:id/notes`, `POST /api/admin/companies/:id/estimate` (`stage.change`), `POST /api/admin/companies/:id/kyc` (`documents.review`, see [kyc-review](kyc-review.md)).
- Cron: `POST /api/cron/reminders` also runs the task alerts and returns `taskAlerts`.
- Components: `src/components/admin/{TaskForm,TaskList,TaskControls,NoteForm,EstimateControl,KycControl}.tsx`, `src/components/portal/ProgressEstimate.tsx`.
- lib modules: `src/lib/staff/{client-record,tasks,task-alerts,estimate,kyc,timeline,queries}.ts`.
- DB: `tasks`, `client_notes`, `companies.estimated_completion_at`, `companies.estimate_updated_at`.

## Behavior and rules
- A VA sees assigned, paid companies only. A task about a company needs that company to be assigned; owning the task is not enough. Marketing sees none of this.
- Notes are staff-only and append-only. Only `client-record.ts` and the notes route may use the table (a test enforces this). The audit log records that a note was added, never its text. Notes about the person (no company) are visible to every staff member who can open the client.
- Other features insert tasks (kinds `booking`, `renewal_request`, `import_review`). A task with no due date is never overdue. A due date means the end of that day, UTC.
- Overdue alerts: email to one person per task per UTC day. That is the owner, else the company's assigned staff member, else the oldest active Super Admin or Operations account, and only someone allowed to see the task.
- Failed messages: client messages from the last 30 days with a failed email, WhatsApp or push. A VA sees only those that point at an assigned company.
- Estimates: one per company, not in the past, not on finished applications. A change sends one portal and email message; the same day again sends nothing.
- Milestones are derived from the company stage and the audit log.

## Data flow
1. Staff submit a form; the route checks the session, the capability and the client.
2. The change and its audit entry are written in one transaction; a client message is queued there.
3. The message is delivered after commit.

## Tests
`tests/staff-record.test.ts`, `tests/reminders.test.ts`. Not covered: SQL filters (the test database applies equality only), page rendering, the forms in a browser.

## Protected-zone touchpoints
None.

## Known gaps / extension points
- No lead score.
- The admin has no inbox, so email is how staff learn of an overdue task. A failed alert email is not retried that day and is not on the failed-messages list.
- Failed messages cannot be resent or dismissed.
