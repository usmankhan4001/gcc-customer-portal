# Feature: My companies and Bring your company

**Slug**: multi-company   **Area**: [client-portal](../modules/client-portal.md)   **Status**: partial   **Spec**: docs/specs/030-customer-screens-onboarding-companies.md   **Last verified against code**: 2026-11-30

## What it does (3 sentences max)
A client with several companies picks one on the dashboard or vault, and those pages show that company's records. "Bring your company" sends details of an existing company to staff for review. No company record is created by the client.

## Where it lives
- Pages / routes: `/dashboard`, `/vault`, `/dashboard/import-company`
- API routes: `POST /api/companies/import` (session; 5 an hour per client)
- Components: `CompanySwitcher`, `ImportCompanyForm`
- lib modules: `src/lib/companies/scope.ts`, `load.ts`, `import.ts`
- DB tables / columns: `companies`, `tasks` (kind `import_review`, `dedupe_key import:<user>:<jurisdiction>:<number>`), audit `company.import_requested`
- Env vars / external services: none

## Behavior and rules
- Unpaid drafts (status `lead`) are not selectable.
- The cookie `gcc_company` is a preference only and is matched against the client's own companies.
- Files with no company show with the only company; with two or more they are listed apart in the vault.
- Orders of unpaid drafts always show. A notification linking to another company is hidden on the dashboard; `/notifications` and the unread badge cover the whole account.
- A share link shows with the company its files belong to.
- General upload is offered only for the newest company, because the upload API files it there; older companies upload against requested documents.

## Data flow
1. Client sends the two-step import form.
2. One task and an audit row are written; the name shows as "Under review".
3. Staff check it in Tasks, add the company in the admin pipeline (any status except lead), and close the task.

## Tests
`tests/customer-screens.test.ts`.

## Protected-zone touchpoints
Reads the session. Vault API unchanged.

## Known gaps / extension points
- No file upload inside the import form.
- To allow general upload for any company, `resolveUpload` (`src/lib/vault/upload.ts`) must accept an owner-checked `company_id`.
