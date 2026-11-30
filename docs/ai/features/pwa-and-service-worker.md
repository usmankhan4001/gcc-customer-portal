# Feature: PWA manifest and service worker

**Slug**: pwa-and-service-worker   **Area**: [platform-and-infra](../modules/platform-and-infra.md)   **Spec**: docs/specs/025-mobile-foundation.md   **Status**: partial (not checked in a browser)   **Last verified against code**: 2026-11-30

## What it does (3 sentences max)
The portal has a web app manifest and a service worker that shows an offline page, caches build files and displays push messages. It never stores a page or an API response.

## Where it lives
- `public/manifest.json`, `public/sw.js`, `public/offline.html`, `public/icons/`.
- `components/layout/ServiceWorkerRegistration.tsx` (mounted in `Providers`, production only).
- `POST /api/v1/app/installed` (`app.installed` event, rate limited).

## Behavior and rules
- Cache `gcc-static-v2`: `/_next/static`, `/icons`, `/fonts`, the manifest and the offline page. Nothing else.
- Page loads go to the network; offline shows `offline.html`.
- Activation deletes every other cache, including the old ones that held pages.
- A tapped notification opens only a page of this site.
- Rename the cache when the rules change.

## Data flow
1. Registration on load. 2. Install or standalone start is reported once per account and platform.

## Tests
`tests/service-worker.test.ts` runs the worker against fake browser objects. Not covered: a real browser.

## Protected-zone touchpoints
None. Middleware only guards signed-in paths, so these files are public.

## Known gaps / extension points
- Old build files stay cached until the cache is renamed.
- No custom install prompt. Icons are all marked maskable; the theme colour differs between manifest and layout.
- `scripts/generate-icons.js` writes to the wrong folders.
