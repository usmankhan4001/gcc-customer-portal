# Feature: Stripe webhook

**Slug**: stripe-webhook   **Area**: [checkout-and-orders](../modules/checkout-and-orders.md)   **Status**: partial   **Last verified against code**: 2026-11-30

## What it does
Stripe calls `POST /api/webhooks/stripe` about payments. The handler verifies the signature, processes each event id once, records what happened to the order and tells staff or the client.

## Entry points
`POST /api/webhooks/stripe`. Public in middleware; the only auth is the `Stripe-Signature` header (`STRIPE_WEBHOOK_SECRET`). Enable these events in the Stripe dashboard: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `payment_intent.payment_failed`, `charge.refunded`.

## Files
- `src/app/api/webhooks/stripe/route.ts` (all handlers).
- `src/lib/webhook-dedupe.ts` (event id claim), `src/lib/billing/renewal.ts` (renewal settlement), `src/lib/billing/alerts.ts` (staff task and email), `src/lib/stripe.ts` (`order_id` is put on the session and on the payment intent).

## Request / response contract
400 for a missing or invalid signature. 200 `{received:true}` (`duplicate:true` for a repeated event id). 500 on a handler error, after releasing the claim so Stripe retries.

## Events
| Event | Effect |
| :--- | :--- |
| completed, async succeeded | Order from `unpaid`, `processing` or `failed` to `paid`, once. Formation: company at `lead` moves to `order_confirmed`. Renewal: marked paid, next year created. |
| completed with `payment_status: unpaid` | Current checkout's order to `processing`. |
| expired, async failed | Current checkout's order to `failed`, unless `paid` or `refunded`. Staff task for any renewal, and for a formation order whose delayed payment failed (not for an abandoned checkout). |
| payment intent failed | No status change. Audit and staff task while the order is not paid or refunded. |
| charge refunded, in full | Order to `refunded`, once. Staff task. |
| charge refunded in part, or of a second payment | No status change. Audit and staff task. |

## Data
`orders` (payment status, Stripe ids, `paid_at`), `companies` (formation payment only), `renewals`, `tasks` (`dedupe_key` `billing:...`), `notifications`, `audit_events`, `processed_webhook_events`.

## Business rules
- Status never goes backwards; a refund never moves the company stage or the renewal status (staff decide).
- Money for a closed renewal or company raises a task and changes only the order.
- Staff alert emails name no client and no amount. They are sent after the commit.

## Tests
`tests/webhooks.test.ts`, `tests/renewal-billing.test.ts`. Not covered: real Stripe, Postgres.

## Protected-zone touchpoints
This route and `src/lib/stripe.ts`.

## Known gaps
- Disputes and chargebacks are not handled.
- The paid amount is not compared with the order amount (the session is created from the order on the server).
- Failed formation orders have no retry button on the dashboard ("Pay now" shows for `unpaid` only).

## Related features
[renewals](renewals.md), [quote-first-checkout](quote-first-checkout.md)
