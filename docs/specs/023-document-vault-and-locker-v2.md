# Spec: Document vault hardening and Locker v2

**Status**: shipped
**Requested by**: owner (issues #7, #19, #37)
**Roadmap ref**: docs/versions/v2.0-foundation-android.md (F0.7), docs/versions/v2.2-habit-tools.md (F2.5)
**Protected files approved**: src/app/api/vault/, src/lib/r2.ts
**Schema change**: yes (additive: `shareable_links.password_hash`, `shareable_links.pack_document_ids`)
**Depends on**: 005 (this finishes its AC1 to AC5), 017
**Touches (for parallel planning)**: src/app/api/vault/, src/app/vault/shared/, src/lib/r2.ts, src/lib/vault/, src/components/portal/ (vault components), src/app/(authenticated)/vault/page.tsx
**Approval**: owner, in chat, 2026-11-30 (staging only)

## Problem
An upload saved its document row (and hid the previous version) before the file reached storage, accepted any file type, and share links were stored readable with no way to withdraw or protect them. The locker had no limits, packs, expiry entry or renewal requests.

## Scope
- In: items below.
- Out (to-do): reading expiry dates or numbers from files (needs an external service), offline copies, annual document review, upsell by gap, expiry reminders (retention work), renewal prices, cleanup of unsaved files in storage, any Dockerfile or entrypoint change.

## Acceptance criteria
- [x] AC1 (005 AC1, changed): presign writes nothing; `POST /api/vault/confirm` checks the file in storage, then saves it and supersedes the previous version in one transaction. No `pending` rows exist.
- [x] AC2: only PDF, JPEG, PNG, WebP and HEIC up to 25 MB, checked at presign, signed into the upload link and checked again at confirm. Category and expiry date are validated.
- [x] AC3: share tokens are stored as SHA-256; the link is returned once. Links made earlier keep working until they expire.
- [x] AC4: the owner can withdraw a link; withdrawn and expired links give no files and are logged as `refused`. The open API returns 404. The page shows "Link expired or invalid" (its HTTP status is not verified, see Rollout).
- [x] AC5: optional link password, stored hashed, checked before any download link, 10 attempts per link per 15 minutes.
- [x] AC6: tier limits are enforced on the server at presign and confirm, and for pack links.
- [x] AC7: a pack link exposes only the selected documents, all owned by its creator.
- [x] AC8: the client can set or clear the expiry date of their own document, at upload or later.
- [x] AC9: "Ask us to renew" creates one `tasks` row (kind `renewal_request`) per document and expiry date.
- [ ] AC10 (issue #37): the task carries a quoted price. No renewal price is configured; the task note asks staff to quote.
- [x] AC11: the checklist upload, including `custom:` requests, works through both steps.

## Owner decisions (defaults chosen here, change by environment variable)
| Setting | Default | Variable |
| :-- | :-- | :-- |
| Documents a free user may hold (no paid company) | 10 | `LOCKER_FREE_MAX_DOCUMENTS` |
| Documents a client may hold | no limit | `LOCKER_CLIENT_MAX_DOCUMENTS` |
| Documents in one pack link (clients only; free users have no packs) | 20 | `LOCKER_PACK_MAX_DOCUMENTS` |

"Client" = a company that is not a lead and not cancelled or refunded. Only active client uploads count; replacements, staff deliverables and old versions do not. Also open: link password minimum (8), link life (7 days, unchanged), download link life from a share link (5 minutes), and whether free users may request renewals (they may).

## Touches
- Schema changes (`src/lib/db/schema.ts`): two nullable columns; `document_access_log.action` gains `refused` (TypeScript only). A migration must be generated and applied before the code runs.
- Routes / API: new `POST /api/vault/confirm`, `POST /api/vault/share/open` (public), `DELETE /api/vault/share/:id`, `PATCH /api/vault/:id`, `POST /api/vault/:id/renewal`; changed `POST /api/vault/presign`, `POST /api/vault/share`.
- Protected areas: document access (approved above).

## Test plan
- Unit (vitest): `tests/vault-v2.test.ts`, `src/lib/r2.test.ts`, the custom upload cases in `tests/staff-actions.test.ts`.
- Manual on staging: upload from the vault page and the dashboard checklist (a real PUT to R2 with its CORS rules), open a plain, a password and a pack link while signed out, open a withdrawn link.

## Rollout & risk
- Existing documents: unchanged and keep working. Rows left by earlier failed uploads (active, no file) are not repaired.
- Existing share links: keep working until their 7 days end; the page now needs one tap on "Show download links". They can be withdrawn from the vault page.
- A page left open across the deploy gets "This page is out of date. Refresh it and upload the file again."
- Rollback: links made after the release stop working on the old code ("Link expired or invalid"), so a password cannot be bypassed.
- The root `loading.tsx` streams pages, so the shared page may answer 200 with the not-found screen.
- The upload link now also signs `content-type` and no longer carries an empty-body checksum; confirm one real upload (client and staff deliverable) on staging.
