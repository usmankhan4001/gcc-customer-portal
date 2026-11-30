# Feature: Share links and bank-ready packs

**Slug**: share-links   **Area**: [vault-and-documents](../modules/vault-and-documents.md)   **Status**: working   **Spec**: docs/specs/023-document-vault-and-locker-v2.md   **Last verified against code**: 2026-11-30

## What it does
A document owner makes a 7-day link to one document, or (clients) one link to several selected documents, with an optional password. Anyone with the link, no login, asks for short-lived download links. The owner sees working links on the vault page and can withdraw them.

## Where it lives
- Pages: `/vault/shared/[token]` (public) with `not-found.tsx`; `/vault`.
- API: `POST /api/vault/share` (owner), `DELETE /api/vault/share/:id` (owner), `POST /api/vault/share/open` (public).
- Components: `ShareButton` (one document, one tap), `SharePanel` (selection, password), `ShareLinks` (withdraw), `SharedFiles` (visitor).
- lib: `src/lib/vault/share.ts`, `rules.ts`, `tier.ts`.
- Tables: `shareable_links` (`token` = SHA-256, `password_hash`, `pack_document_ids`), `document_access_log`, `audit_events`.

## Behavior and rules
- The raw token (48 hex) is returned once and never stored. Lookup matches the hash, or the raw value for links made before spec 023 (all expire within 7 days of release; a stored hash cannot be used as a token).
- A link exposes `pack_document_ids`, else `document_id`, and only documents owned by the link's creator. It serves that exact file even after a newer version replaces it.
- Creating needs active documents owned by the caller. Packs need a paid company and at most `LOCKER_PACK_MAX_DOCUMENTS` (default 20).
- Password: 8 to 100 characters, scrypt hash; 10 attempts per link per 15 minutes; 60 opens per IP per 15 minutes.
- The page shows only the document count. Names and download URLs (5 minutes) come from the open API, so link previews do not count as views.
- Open logs `viewed` per document plus an audit row before any URL is issued. Withdrawn, expired and wrong-password attempts log `refused`.

## Data flow
1. Owner creates the link; the vault shows or copies the URL.
2. Visitor opens the page; invalid, withdrawn or expired shows "Link expired or invalid".
3. Visitor taps "Show download links" (and types the password).

## Tests
`tests/vault-v2.test.ts` (share links, packs). Not covered: the page and components in a browser.

## Protected-zone touchpoints
`src/app/api/vault/**`, `src/lib/r2.ts`.

## Known gaps
- The page may answer HTTP 200 with the not-found screen because the root `loading.tsx` streams (not verified).
- Withdrawing does not cancel a download URL already issued (up to 5 minutes).
- Rate limits are per server instance and reset on restart.
- Staff cannot see or withdraw a client's links.
