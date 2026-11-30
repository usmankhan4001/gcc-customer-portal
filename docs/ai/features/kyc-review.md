# Feature: KYC review

**Slug**: kyc-review   **Area**: [vault-and-documents](../modules/vault-and-documents.md)   **Status**: partial   **Last verified against code**: 2026-11-30

## What it does
Staff accept or reject each client upload, with a reason for a rejection that the client receives. Staff or the WhatsApp reference flow record that the official identity check is complete, and the client vault shows the result.

## Entry points
- `POST /api/admin/documents/:id/review` `{ decision: 'accept' | 'reject', reason? }` (staff session, `documents.review`); screens `/admin/documents` and the company and client pages.
- `POST /api/admin/companies/:id/kyc` `{ completed, reference?, reason? }` (`documents.review`); control on `/admin/companies/:id?tab=documents`.
- WhatsApp inbound: `POST /api/webhooks/whatsapp` -> `handleKycReference` (see [whatsapp-inbound-webhook](whatsapp-inbound-webhook.md)).
- `/admin` pipeline: moving a company to `active` also sets `official_kyc_completed`.

## Data
`documents.review_status`, `reviewed_by`, `reviewed_at`, `rejection_reason`; `companies.official_kyc_completed`, `official_kyc_reference`.

## Business rules
- A VA acts on assigned clients only. Only client uploads are reviewed.
- Recording completion sends one portal message. Reopening needs a reason and sends nothing. Saving the same value changes nothing.
- References are not checked against any official source.

## Tests
`tests/staff-record.test.ts` (identity check route).

## Known gaps
The old mock `POST /api/admin/kyc/review` was removed (spec 026).
