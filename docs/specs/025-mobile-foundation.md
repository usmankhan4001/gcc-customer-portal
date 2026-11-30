# Spec: Mobile foundation (token sign-in, push, PWA, Android shell, account deletion, seed route removal)

**Status**: in-progress
**Requested by**: owner (GitHub issues #9, #11, #15, #16, #17 and #21)
**Roadmap ref**: docs/versions/v2.0-foundation-android.md (F0.3, F0.4, F0.5)
**Protected files approved**: src/lib/auth.ts, src/lib/session.ts, src/lib/r2.ts
**Schema change**: yes (additive)
**Depends on**: 023, 024, 026 (merged from agent/portal-nov-gaps)
**Touches (for parallel planning)**: src/lib/{app-auth,account,fcm,push,browser-push,native-bridge,signals,auth,session,otp,r2,events}, src/lib/notify/send.ts, src/app/api/{v1,well-known,push,cron,auth/verify-otp,dev}, src/app/legal/, src/app/(authenticated)/profile/, public/sw.js, mobile/
**Approval**: owner, in chat, 2026-11-30 (staging only)

## Problem
The portal cannot be shipped as an app: sign-in is cookie only, web push never worked, the service worker would have stored private pages, there is no way to delete an account, and a route that creates test users exists in the app.

## Scope
- In: the above, a Capacitor configuration with build notes, draft privacy and account-deletion pages.
- Out: installing or building the Android project, biometric lock, iOS, retrying failed messages, a legal retention policy, deleting data held by outside providers (analytics, payment, email, WhatsApp).

## Acceptance criteria
- [x] AC1 (#15): A WhatsApp code returns an access and a refresh token. An expired access token is replaced by refreshing. A revoked or reused refresh token fails; reuse revokes the session and is audited. (`tests/app-auth.test.ts`)
- [x] AC2 (#15): Staff, disabled and deleted accounts get no app tokens. Web cookie sign-in, staff 2FA and role checks are unchanged. (`tests/app-auth.test.ts`, existing auth tests)
- [x] AC3 (#16, #9): One Android token and one browser subscription both receive a message; dead tokens are removed; nothing is sent or broken without keys. (`tests/push.test.ts`, push services mocked)
- [ ] AC3 manual: the same on a real phone and browser (needs owner keys).
- [x] AC4 (#11): The service worker is registered in production and never stores a page or an API response. (`tests/service-worker.test.ts`)
- [x] AC5 (#17): A client who confirms (password or WhatsApp code, plus typing DELETE) has their personal data and files removed; staff cannot; the audit log survives. (`tests/account-deletion.test.ts`, in-memory database)
- [ ] AC5 manual: delete a test account on staging with a real database and file storage.
- [x] AC6 (#17): An app link or tapped notification opens the matching portal screen; other sites are ignored. (`tests/native-bridge.test.ts`)
- [ ] AC7 (#17): A signed AAB builds. Owner step, `mobile/README.md`.
- [ ] AC8 (#17): Internal-track install works. Owner step.
- [x] AC9 (#21): The seed route does not exist; the local script refuses a non-local database. (`tests/seed-route-removed.test.ts`)
- [x] AC10: `app.installed` and `push.opted_in` events are recorded. (`tests/push.test.ts`, `tests/app-auth.test.ts`)

## Touches
- Schema changes (`src/lib/db/schema.ts`): `users.deleted_at`; tables `app_sessions`, `device_tokens`, `pending_file_deletions`. No migration is committed; the lead generates it.
- Routes / API: `/api/v1/auth/{otp/verify,refresh,logout,devices,devices/[id]}`, `/api/v1/devices`, `/api/v1/app/installed`, `/api/v1/me/alerts`, `/api/v1/account/delete` and `/code`, `/api/well-known/assetlinks`; removed `/api/dev/seed-test-users`.
- Protected areas: auth and sessions (`auth.ts` rejects deleted client accounts, `session.ts` accepts a bearer token when there is no cookie), document access (`r2.ts` gains `deleteFilesUnder`). Middleware is unchanged.

## Test plan
- Unit (vitest): the files named above.
- Manual / route check: the unticked criteria; `mobile/README.md` acceptance checks.

## Rollout & risk
- The migration must be applied before this code runs: client session checks read `users.deleted_at`.
- Deletion cannot be undone. The owner must decide legal retention (`docs/ai/features/account-deletion.md`) before production.
- Rollback: revert the merge; the new column and tables are harmless to old code. Deleted data does not come back.
