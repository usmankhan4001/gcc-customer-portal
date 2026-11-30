# Feature: Staff document requests, messages and restricted-order review

**Slug**: staff-requests-and-messages   **Area**: [client-portal](../modules/client-portal.md)   **Status**: partial   **Last verified against code**: 2026-11-28

## What it does
Staff ask a client for a document and write service messages from the client record. Orders that declare a restricted industry are listed on the admin dashboard and emailed to Super Admin and Operations.

## Entry points
- `POST /api/admin/companies/:id/document-requests` `{ requirementKey | label, note?, dueDate }` (`documents.review`).
- `POST /api/admin/companies/:id/messages` `{ title, message, email, whatsapp }` (`messages.send`); returns each channel's result.
- `/admin/companies/:id?tab=documents|messages`.
- Dashboard section "Orders needing a manual review"; `POST /api/admin/orders/:quoteId/screened` (`orders.screen`).

## Files
- `src/lib/staff/requests.ts` (input rules), `src/lib/staff/client.ts` (access check), `src/lib/catalog/checklist.ts` and `load-checklist.ts`.
- `src/lib/notify/events.ts`, `plan.ts`, `send.ts`.
- `src/lib/orders/screening.ts`, `screening-alert.ts`, `src/components/admin/RestrictedOrders.tsx`.

## Business rules
- A VA acts on assigned clients only; Marketing cannot. Unpaid drafts and disabled accounts are refused.
- One `document_requests` row per company and document; asking again moves the due date and restarts the 3 and 7 day reminders. At most once a day.
- Only a missing or rejected item can be requested. A request makes the item required.
- Messages are one line (WhatsApp template rule), always copied to the portal, and cannot repeat within five minutes.
- Screening state lives in the audit log: `order.restricted_industry` until `order.restricted_reviewed`. One email per quote.

## Tests
`tests/staff-actions.test.ts`, `tests/order-flow.test.ts`.

## Protected-zone touchpoints
`src/app/api/vault/presign` looks custom requests up in `document_requests`, for the signed-in client's own paid company only (owner approved 2026-11-28).

## Known gaps
- No message templates, scheduling or group sends. Failed messages are listed at `/admin/messages/failed` (see [staff-client-record](staff-client-record.md)).
- Due dates are shown to the client; nothing happens when one passes.
