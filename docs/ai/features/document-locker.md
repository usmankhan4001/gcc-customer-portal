# Feature: Document Locker

**Slug**: document-locker   **Spec**: docs/specs/023-document-vault-and-locker-v2.md   **Last verified against code**: 2026-11-30

## What it does (3 sentences max)
Groups a client's documents into corporate kit folders with status badges and warns about missing essential documents per jurisdiction (spec 017). The client records expiry dates, asks us to renew a document, and selects documents for a share or bank-ready pack link. Tier limits are decided on the server.

## Where it lives
- Pages / routes: `src/app/(authenticated)/vault/page.tsx`
- API routes (session cookie, owner only): `GET /api/vault/[id]/download`, `PATCH /api/vault/[id]` (expiry), `POST /api/vault/[id]/renewal`; uploads and links: [vault-upload](vault-upload.md), [share-links](share-links.md)
- Components: `DocumentLocker`, `DocumentExpiry`, `SharePanel`, `ShareLinks`, `ShareButton`, `VaultUploader`
- lib modules: `src/lib/vault/locker.ts`, `rules.ts` (limits, expiry parsing), `tier.ts`
- DB tables / columns: `documents` (`expiry_date`), `tasks` (kind `renewal_request`), `companies`
- Env vars: `LOCKER_FREE_MAX_DOCUMENTS` (10), `LOCKER_CLIENT_MAX_DOCUMENTS` (none), `LOCKER_PACK_MAX_DOCUMENTS` (20)

## Behavior and rules
- The vault shows the selected company only ([multi-company](multi-company.md)); missing essentials are warned about only for an active company.
- Folders: `incorporation_kit`, `tax_records`, `kyc_identification`, `compliance_filings`.
- Badges: `verified` (a client upload staff accepted, or a finished document staff added), `rejected`, `pending_review`, `expired` (expiry date passed), `missing_essential`.
- Expiry: typed by the client as `YYYY-MM-DD` (2000 to 2099), on active documents they own, including staff deliverables. Stored as UTC midnight, so the badge turns `expired` at the start of that day.
- Renewal request: one task per document and expiry date (`dedupe_key renewal_request:<id>:<date|none>`), owner = the company's assigned staff member if any, no due date and no price.
- Limits: see spec 023. Existing documents over a limit stay; only new uploads stop.

## Data flow
1. The server page loads active documents, the company, working share links and the pack size allowed.
2. `locker.ts` groups and badges them.
3. Edits call the routes above and refresh the page; each writes an audit row.

## Tests
`src/lib/vault/locker.test.ts`, `tests/adversarial-locker.test.ts`, `tests/vault-v2.test.ts`. Not covered: the components in a browser.

## Protected-zone touchpoints
`src/app/api/vault/**`, `src/lib/r2.ts`.

## Known gaps / extension points
- To-do: read expiry dates and numbers from files (needs an external service).
- Not built: offline copies, annual review, upsell by gap, ZIP download. Expiry reminders belong to the retention work and read `documents.expiry_date`.
