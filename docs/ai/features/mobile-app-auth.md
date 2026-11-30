# Feature: Mobile token sign-in and device list

**Slug**: mobile-app-auth   **Area**: [auth](../modules/auth.md)   **Status**: partial (not run against a real database)   **Spec**: docs/specs/025-mobile-foundation.md   **Last verified against code**: 2026-11-30

## What it does (3 sentences max)
A native client signs in with a WhatsApp code and receives a short access token and a rotating refresh token. The access token works wherever a route uses `getServerSession()`. Clients see and remove app devices on their profile.

## Where it lives
- API routes: `POST /api/v1/auth/otp/verify` (code), `/refresh` and `/logout` (refresh token), `GET /devices` and `DELETE /devices/[id]` (session). Codes are requested with the existing `POST /api/auth/send-otp`.
- Components: `portal/AppDevices`.
- lib modules: `app-auth.ts`, `session.ts`, `otp.ts` (`otpSignInUser`).
- DB tables: `app_sessions`.
- Env vars: `JWT_SECRET` (keys are derived from it).

## Behavior and rules
- Access token 15 minutes. Refresh token: 30 days unused, 180 days at most. Only its keyed hash is stored.
- Each refresh replaces the token. A used token presented again revokes the session and writes `app_session.reuse_detected`.
- Active, not deleted clients only. Staff use the web with their second factor.
- A request with a `gcc_session` cookie is judged by the cookie; the bearer header is read only without one.
- The access token is checked against the database on each call, so removal is immediate.

## Data flow
1. Code verified, session row created, tokens returned.
2. The app sends `Authorization: Bearer <access>`; on 401 it refreshes, one request at a time.
3. Logout revokes the session and, if given, removes the push token.

## Tests
`tests/app-auth.test.ts`. Not covered: a real database.

## Protected-zone touchpoints
Auth and sessions.

## Known gaps / extension points
- No grace period: a retried refresh after a lost response signs the person out.
- The Capacitor shell uses the web cookie, not this API.
- These routes read the cookie only: `auth/session`, `companies/revenue-estimate`, `notifications/*`, `onboarding/complete`, `orders`, `push/subscribe`, `vault/[id]/download`. A native client needs them moved to `getServerSession()`.
