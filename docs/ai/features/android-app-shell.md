# Feature: Android app shell

**Slug**: android-app-shell   **Area**: [platform-and-infra](../modules/platform-and-infra.md)   **Status**: partial (never built)   **Spec**: docs/specs/025-mobile-foundation.md   **Last verified against code**: 2026-11-30

## What it does (3 sentences max)
A Capacitor app that loads the deployed portal in a WebView, adds native push and opens portal links. It is configuration and code only: nothing has been installed or built.

## Where it lives
- `mobile/` (own `package.json`, `capacitor.config.ts`, build and release steps in `README.md`); excluded from the web typecheck, tests and image.
- `src/lib/native-bridge.ts`, `components/layout/NativeBridge.tsx`.
- `GET /.well-known/assetlinks.json` (rewrite to `/api/well-known/assetlinks`).
- Env vars: `ANDROID_APP_ID`, `ANDROID_CERT_SHA256` (404 until set), build-time `CAP_SERVER_URL`.

## Behavior and rules
- Only https links to the portal's own address are opened.
- Push registration runs on signed-in pages; sign-out removes the token.
- No service-worker push inside the app.

## Data flow
1. App starts, loads the portal, asks for notification permission.
2. The token goes to `POST /api/v1/devices`.

## Tests
`tests/native-bridge.test.ts` with fake plugins. Not covered: anything on a device.

## Protected-zone touchpoints
None.

## Known gaps / extension points
- Biometric lock not built. Camera upload relies on the file field, untested.
- Capacitor version range and application id are unconfirmed.
