# Feature: Quote-first checkout, invoice and first task

**Slug**: quote-first-checkout   **Spec**: owner's "Before registration" requirements   **Last verified against code**: 2026-11-28

## What it does
A client picks a package at `/start/<jurisdiction>`, signs in, gives their details, verifies their WhatsApp number, accepts the terms and pays through Stripe. After payment they get a confirmation page and email, a PDF invoice, and a first dashboard task: three company name options and the nature of business.

## Where it lives
- Pages / routes: `/start/[jurisdiction]`, `/start/[jurisdiction]/order`, `/dashboard/confirmation?order=`, `/legal/engagement-agreement` (placeholder), `/checkout/[id]` (redirect to `/start`).
- API routes: `POST /api/quotes` (public); `POST|PUT /api/orders/phone`, `POST /api/orders`, `POST /api/companies/:id/details` (signed-in owner); `GET /api/orders/:id/invoice` (owner, or staff with `clients.view` on that client); `POST /api/webhooks/stripe` (signature).
- Components: `start/OrderForm`, `portal/CompanyDetailsTask`.
- lib modules: `otp`, `catalog/order`, `orders/confirmation`, `orders/invoice`, `stripe`.
- DB: `users.whatsapp_verified_number`, `users.whatsapp_verified_at`, `companies.name_options`, `companies.business_activity` (migration 0008); `orders.line_items`; `user_consents`; `audit_events`.
- Env: `NEXT_PUBLIC_TERMS_URL`, `ENGAGEMENT_AGREEMENT_URL`, `INVOICE_ISSUER_NAME`, `INVOICE_ISSUER_ADDRESS`, `INVOICE_ISSUER_TAX_ID`; Stripe, WhatsApp, Resend.

## Behavior and rules
- The price is computed on the server from the catalog. `expectedTotalCents` only detects a change.
- Payment needs the submitted number to equal both `users.whatsapp_number` and `users.whatsapp_verified_number`. Changing the number un-verifies it.
- Codes use the login OTP store and template: 10 minutes, 5 attempts, send and verify are rate limited, no code in any response.
- Acceptance of terms and engagement agreement is written to `user_consents` (with `TERMS_VERSION`, order id, IP, user agent) before the Stripe session is created.
- A restricted-industry "yes" writes an audit row and stops; nothing is created or charged.
- Retrying a quote reuses the order and first expires the earlier Stripe session; a completed session blocks the retry.
- Webhook: order, company, audit rows and notification commit in one transaction; delivery happens after. A failed or expired session only affects the order's current session. Renewal orders and the other payment events: [stripe-webhook](stripe-webhook.md).
- Invoice: paid orders only, generated on request, download audited. Issuer details come from env, otherwise a visible placeholder.
- Names can be sent or corrected only in `order_confirmed`, `documents_under_review`, `kyc_pending`.

## Data flow
1. Quote -> sign in -> `/api/orders/phone` (send, verify).
2. `/api/orders` -> user, lead company, unpaid order, consents -> Stripe.
3. Webhook -> order paid, company at `order_confirmed`, VA assigned, confirmation sent.
4. Dashboard task -> `companies.name_options`, `business_activity`, `company_name`.

## Tests
`tests/order.test.ts`, `tests/order-flow.test.ts`, `tests/invoice.test.ts`, `tests/webhooks.test.ts`. Not covered: real Stripe, WhatsApp, email, Postgres, and the React screens in a browser.

## Protected-zone touchpoints
OTP routes, checkout, Stripe, Stripe webhook, document access, database schema.

## Known gaps / extension points
- `TERMS_VERSION` is a placeholder; the engagement agreement text is not supplied.
- Invoice numbers are unique but not consecutive. The PDF font covers Latin text only.
- Details are not saved as drafts; documents cannot be uploaded before payment.
- A restricted-industry case has no staff queue.
- `/admin/pricing` (`jurisdiction_pricing`) no longer affects any checkout.
