# Scheduled reminders

`POST /api/cron/reminders` sends every reminder that is due. Run it **once a day**. Nothing schedules it by itself.

## Setup
1. Set `CRON_SECRET` on the app (long random value, e.g. `openssl rand -hex 32`). Unset: the endpoint answers 503 and sends nothing.
2. Check `RESEND_API_KEY`, `NEXT_PUBLIC_APP_URL`, `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID`, and that the template `gcc_client_update` (two body parameters) is approved in WhatsApp Manager.
3. In Dokploy, add a daily schedule on the portal application, `0 5 * * *` if the server clock is UTC (09:00 Dubai, 13:00 Hong Kong), that runs this inside the container:
   ```sh
   node -e "fetch('http://127.0.0.1:3005/api/cron/reminders',{method:'POST',headers:{authorization:'Bearer '+process.env.CRON_SECRET}}).then(async r=>{console.log(r.status,await r.text());process.exit(r.ok?0:1)})"
   ```
   From outside the server: `curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://portal.gccstartup.com/api/cron/reminders`

The response is `{"due":n,"sent":n,"alreadySent":n,"failed":n,"taskAlerts":{...},"fileDeletions":{"deleted":n,"failed":n}}`. The same run deletes files of deleted accounts that are still waiting, so it must stay scheduled. `alreadySent` is normal: a reminder stays due until the next mark, and is skipped once recorded. `sent` means recorded and handed to the channels. A non-200 status means the run, or at least one reminder, failed; running again is safe.

## Before the first run
The first run sends what is already due for existing data: one overdue notice per overdue renewal, one reminder per company with documents missing for 3 days or more, plus signature and inactivity reminders. Review old and test companies and renewal rows first. Do not point staging at real client contacts.

## What is sent
| Trigger | When | Channels |
| :--- | :--- | :--- |
| Required document still missing (counted from payment, or from the rejection) | 3 and 7 days | Email, WhatsApp |
| Renewal not paid or renewed | 90, 60, 30, 15, 7 days before, due date, once when overdue | Email, WhatsApp, in-portal |
| Still at Signatures pending | 2 days | Email, WhatsApp |
| On hold waiting on the client, nothing uploaded since | 5 days | Email |

- Days to a renewal are calendar days in UTC. The other follow-ups need the full number of days to have passed.
- A missed day does not create a backlog: only the nearest mark is sent.
- Every message also appears in the client's portal inbox. The client's email and WhatsApp preferences apply.
- Companies that are unpaid, archived, cancelled or refunded, and disabled client accounts, get nothing.

## Checking delivery
Each message is a `notifications` row (unique `dedupe_key`, `email_status`, `whatsapp_status`) and an audit event `reminder.sent`. Renewal reminders are listed on `/admin/renewals`. A failed channel is **not retried** automatically; staff can send a renewal reminder again from that page (once per day).
