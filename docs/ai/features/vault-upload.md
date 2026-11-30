# Feature: Vault upload

**Slug**: vault-upload   **Area**: [vault-and-documents](../modules/vault-and-documents.md)   **Status**: working   **Spec**: docs/specs/023-document-vault-and-locker-v2.md   **Last verified against code**: 2026-11-30

## What it does
A client uploads a file from the vault page or the dashboard checklist. The browser gets a short-lived upload link, puts the file in storage, then asks the server to save it. No document row exists, and nothing is replaced, until the second call has seen the file in storage.

## Where it lives
- UI: `VaultUploader` (vault page, with optional expiry date), `DocumentChecklist` (dashboard); both call `src/lib/vault/client-upload.ts`.
- API: `POST /api/vault/presign`, `POST /api/vault/confirm` (session cookie).
- lib: `src/lib/vault/upload.ts` (shared checks, replacement, limit), `rules.ts`, `tier.ts`, `src/lib/r2.ts`.
- Tables: `documents`, `document_versions`, `audit_events`; reads `companies`, `catalog_document_requirements`, `document_requests`.
- Env: `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `LOCKER_*`.

## Behavior and rules
- Types: PDF, JPEG, PNG, WebP, HEIC (`UPLOAD_MIME_TYPES`), 1 byte to 25 MB. Content type and length are signed into the link (300 s) and re-checked from storage at confirm.
- `presign` body: `{ category | requirement_key + company_id, file_name, file_size, mime_type, expiry_date?, two_step: true }` returns `{ upload_url, r2_key, expires_in_seconds }`. Without `two_step` it answers 409 (page from before the change).
- `confirm` body: the same fields plus `r2_key` returns `{ document_id }`. The key must start with `vault/<own user id>/`. Repeating it returns the same document.
- A checklist upload must match an active catalog requirement, or a `custom:` request, of the client's own paid company.
- Replacement: an active client upload of the same company and requirement (or category) becomes `superseded` and is recorded in `document_versions`, in the same transaction as the new row. Staff deliverables are never replaced.
- Tier limit: checked at both steps (403). The user row is locked during confirm.
- Storage not configured: 503 with a clear message.

## Data flow
1. presign: session, validation, limit; returns the link. No writes.
2. Browser PUT to storage.
3. confirm: session, validation, HEAD, transaction (lock, duplicate check, limit, version, insert, audit).

## Tests
`tests/vault-v2.test.ts` (uploads, limits), `tests/staff-actions.test.ts` (custom requests), `src/lib/r2.test.ts` (signed link). Not covered: a real upload to R2, row locking on a real database.

## Protected-zone touchpoints
`src/app/api/vault/**`, `src/lib/r2.ts`.

## Known gaps
- A file that is never confirmed stays in storage with no row; add a cleanup job or bucket rule.
- The link stays writable for 5 minutes, so its owner could swap the file (same type and size) after saving it.
- File content is not inspected or virus-scanned; the type is what the browser declared.
- Browsers that report no type for HEIC files are refused.
