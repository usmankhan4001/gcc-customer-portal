# Spec: Renewal payments and failed, expired and refunded payment events

**Status**: in-progress
**Requested by**: owner (GitHub issues #5 and #38)
**Roadmap ref**: F3.1 renewal engine; service catalog and Stripe checkout
**Protected files approved**: src/lib/stripe.ts, src/app/api/webhooks/stripe/route.ts
**Schema change**: yes
**Depends on**: none
**Touches (for parallel planning)**: src/lib/billing/, src/lib/notify/{due,events}.ts, src/app/api/renewals/, src/app/api/admin/renewals/, src/app/api/webhooks/stripe/, src/lib/stripe.ts, src/components/portal/Renewal*, renewal staff screens
**Approval**: owner, in chat, 2026-11-30 (staging only)

## Problem
Staff can record renewals and clients are reminded, but nobody can pay one online. Failed, expired and refunded payments are not handled beyond marking an expired checkout.

## Scope
- In: a fee per renewal, one-click payment by the client, settlement by webhook, next year's renewal, failed, expired and refunded events, staff alerts, a 15 day reminder.
- Out: default fees in the catalog, copying a fee to the next year, invoice or fee-due reminders, disputes and chargebacks, a retry button for failed formation orders, renewal terms acceptance (no text supplied).

## Acceptance criteria
- [ ] AC1: Reminders go at 60, 30 and 15 days, each once. The earlier 90 day, 7 day, due date and overdue reminders still work.
- [ ] AC2: Only a Super Admin (`prices.edit`) sets or clears a renewal fee. A renewal with no fee offers no payment.
- [ ] AC3: The owner of the company pays with one click. The amount is the stored fee; the request body is ignored. Anyone else gets 404.
- [ ] AC4: Only one checkout per renewal can be paid: a new checkout, a fee change or a manual paid/renewed first closes the old one, and nothing changes if it cannot be closed.
- [ ] AC5: The payment webhook marks the renewal paid once and creates next year's renewal once, without a fee, and tells the client once.
- [ ] AC6: Money for a closed renewal or company changes nothing else and raises a staff task.
- [ ] AC7: A failed, expired or declined renewal payment leaves the renewal open and alerts staff (task and email) once per checkout or payment.
- [ ] AC8: No later failure event changes a paid or refunded order; an earlier checkout's event does not affect the current one.
- [ ] AC9: A full refund marks the order refunded once; a partial refund or a refund of a second payment changes no status. Both alert staff. Neither moves the company stage or the renewal status.
- [ ] AC10: Webhooks stay signature-checked and deduplicated by event id; a handler error releases the claim.
- [ ] AC11: With Stripe not configured, paying says so and changes nothing.

## Touches
- Schema changes (`src/lib/db/schema.ts`): yes, `renewals.fee_cents integer` (nullable). The migration is generated at merge.
- Routes / API: new `POST /api/renewals/:id/pay`; `fee` on the two staff renewal routes; five more Stripe event types.
- Protected areas: Stripe helper (payment metadata, optional email) and Stripe webhook.

## Test plan
- Unit (vitest): `tests/renewal-billing.test.ts`, `tests/reminders.test.ts`, `src/lib/notify/plan.test.ts`; existing webhook, order and staff tests still pass.
- Manual on staging with Stripe test mode: set a fee, pay, check the renewal and next year's row; let a checkout expire; decline a card; refund fully and partly; check the dashboard at 360px by keyboard.

## Rollout & risk
- The migration must run before the new code serves requests (the dashboard reads every renewal column).
- In the Stripe dashboard enable `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `payment_intent.payment_failed`, `charge.refunded`.
- Open renewals already 8 to 15 days from due get the 15 day reminder on the first run.
- Rollback: redeploy the previous build; the extra column can stay.
