# Feature: Push notifications (browser and app)

**Slug**: web-push   **Area**: [messaging-and-notifications](../modules/messaging-and-notifications.md)   **Spec**: docs/specs/025-mobile-foundation.md   **Status**: partial (needs keys; real delivery not checked)   **Last verified against code**: 2026-11-30

## What it does (3 sentences max)
`sendPushToUser` sends to every browser subscription (Web Push) and app device (FCM) of a client. Client messages are pushed as well as stored in the portal. Clients opt in on their profile or in the app.

## Where it lives
- API routes (session): `POST /api/push/subscribe`, `/unsubscribe`, `POST|DELETE /api/v1/devices`, `PATCH /api/v1/me/alerts` (email and WhatsApp choices).
- Components: `PushNotificationToggle`, `AlertPreferences`, `LogoutButton`.
- lib modules: `push.ts`, `fcm.ts`, `browser-push.ts`, `notify/send.ts`.
- DB tables: `push_subscriptions`, `device_tokens`, `notifications.push_status`.
- Env vars: `NEXT_PUBLIC_VAPID_PUBLIC_KEY` (build time), `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `FCM_SERVICE_ACCOUNT_JSON`.

## Behavior and rules
- A channel without keys is skipped. Sending never throws.
- Dead browser subscriptions and app tokens are deleted; other errors keep them.
- Subscription addresses must be https on a public host.
- "Payment received" is pushed by the Stripe webhook, so `notify/send.ts` skips it.
- Sign-out stops push on that device.

## Data flow
1. A change queues a notification row. 2. After commit, email, WhatsApp and push are sent and statuses stored.

## Tests
`tests/push.test.ts`, push services mocked. Not covered: real delivery.

## Protected-zone touchpoints
None changed. The Stripe webhook calls `sendPushToUser`.

## Known gaps / extension points
- Failed sends are not retried.
- One request per device.
