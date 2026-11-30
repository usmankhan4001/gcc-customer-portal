# Feature: Account deletion

**Slug**: account-deletion   **Area**: [client-portal](../modules/client-portal.md)   **Status**: partial (not run against a real database or storage)   **Spec**: docs/specs/025-mobile-foundation.md   **Last verified against code**: 2026-11-30

## What it does (3 sentences max)
A client permanently deletes their own account. Personal data and files are erased; records of a paid or started engagement are kept without personal details. Staff accounts cannot be deleted this way.

## Where it lives
- Pages / routes: `/profile/delete-account` (signed in), `/legal/delete-account` (public, draft), `/legal/privacy` (draft).
- API routes: `POST /api/v1/account/delete` and `/code` (session, clients only).
- Components: `DeleteAccountForm`.
- lib modules: `account/delete.ts` (`DELETION_POLICY`, `deleteClientAccount`, `purgeQueuedFiles`), `account/confirm.ts`, `r2.ts` (`deleteFilesUnder`).
- DB tables / columns: `users.deleted_at`, `pending_file_deletions`.
- Env vars / external services: the existing R2 variables.

## Behavior and rules
- Confirmation: type DELETE, plus the password, or a WhatsApp code when there is no password. Accounts with neither confirm by typing only.
- Refused while a payment is `processing`, or when an open checkout cannot be closed.
- A company is kept when its status is not `lead` or it has a paid, refunded or processing order.

| Data | Result |
| :--- | :--- |
| Files in storage (identity documents included), all versions, generated lead PDFs | Deleted |
| Share links, document requests, notifications, push subscriptions, device tokens, app sessions, saved items, quotes, login codes, client notes, events, leads | Erased |
| Draft companies with their orders, renewals, milestones | Erased |
| Kept companies | Kept: name (replaced if it holds the person's name), jurisdiction, status, dates. Free text and revenue estimate erased |
| Kept orders and renewals (incl. `renewals.order_id`) | Kept: amounts, dates, payment ids. Contact and activity details erased from invoice data |
| Kept companies' document rows and their access log | Kept without file name, storage key or reason |
| Tasks | Erased, or anonymised when about a kept company; a staff follow-up task is added |
| Consents | Kept, without IP, browser or lead link |
| Referrals | Own unpaid erased, paid anonymised; the person's name and email removed from others' |
| User row | Anonymous disabled placeholder |
| Audit log | Unchanged (append-only; some entries hold names and emails) |

`DELETION_POLICY` states this per table; a test fails when a new table pointing at a user, company, document, lead or order is not listed.

## Owner decisions needed (before production)
1. Which records must be kept by law, and for how long: orders and invoices, company registration records, identity (KYC) documents. Today KYC files are deleted and cannot be recovered; order and company records are kept indefinitely.
2. Whether names and emails in the audit log may stay.
3. Removing the person from outside providers (analytics, payment, email, WhatsApp): not done by this feature.
4. Wording of the privacy and deletion pages (drafts with placeholders).

## Data flow
1. The form posts the confirmation.
2. Open checkouts are closed.
3. One transaction queues file keys, erases and anonymises rows, writes `account.deleted`.
4. Queued files are deleted; failures stay queued for the daily job (`/api/cron/reminders`). The user's upload folder is swept after one hour, so it needs that job.

## Tests
`tests/account-deletion.test.ts` (in-memory database, mocked storage). NOT covered: a real PostgreSQL (foreign keys were checked by reading the schema), real R2 listing and deletion.

## Protected-zone touchpoints
Document access (`r2.ts`), auth (`auth.ts` rejects deleted accounts), money (calls the existing `releaseCheckout`).

## Known gaps / extension points
- Another device's web cookie passes middleware until it expires (7 days at most); pages show no data and APIs refuse it.
- Leads are matched by email and phone too, and a client's email is not verified.
- 500 queued files per run.
