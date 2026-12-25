# Deploying Sell More

For the person who deploys. Names only, never values. Everything here is off for users until step 8, and each step can be
undone. Sell More needs the Savers release (`docs/savers/DEPLOYMENT.md`) to be on the server already.

**Not rehearsed yet.** Do steps 1 to 7 on a copy first and correct this page where it differs.

## 1. Before you start
- The whole gate is green (`TESTING.md` §1) and the open points in `api/SM12.md` are closed.
- The client has answered `CLIENT_QUESTIONS.md`: final fees, terms text, GST, who approves businesses. The terms version is
  still `DRAFT-2026-12`; **don't launch with a draft**.
- A fresh database backup.

## 2. Order
1. svforb with `SELL_MORE_ENABLED=false`. 2. Portal with its switch off. 3. App build (`SELL_MORE_LAUNCHED` is `true` since 25 Dec 2026: every store build or production update shows it).
4. Set-up below. 5. Switch on in staging, then production, for the pilot.

## 3. Environment
| Where | Name | Value |
|---|---|---|
| svforb | `SELL_MORE_ENABLED` | On when unset (since 25 Dec 2026). `false`: every Sell More route is 404 and no job runs |
| svforb | `FRONTEND_URL` | Already there. Links in emails start with it |
| svforb | `STRIPE_PAYMENTS_WEBHOOK_SECRET` | Already there (Savers) |
| Portal | `NEXT_PUBLIC_SELL_MORE_ENABLED` | `false` until step 8. Read when the portal is **built**, so build again to change it |
| App | `SELL_MORE_LAUNCHED` in `src/config/features.ts` | In the code, so it needs a new app version |

Redis must keep its data without eviction (`noeviction`), as for Savers: the timers live there.

## 4. Migrations
`npx prisma migrate deploy` applies, in this order:

| Migration | What it does | Undo (only while Sell More has no real data) |
|---|---|---|
| `20270105100000_sell_more_groundwork` | Adds `sites.state` and an audit area | `ALTER TABLE sites DROP COLUMN "state";` The extra `AuditArea` value stays; it does nothing |
| `20270106100000_sell_more_core` | 27 new tables, 29 new types, one new approval status. Copies old Sell More agreements into `org_fee_overrides` | Drop the tables that start with `sell_more_`, and `stock_lots`, with `CASCADE`; then the types that start with `SellMore` (except `SellMoreVerificationStatus`, which is older) and `StockLot`. Copied rows in `org_fee_overrides` may stay |

Both only add. The old version of the server keeps working after them, so **rolling back the code needs no undo**.
After an undo, delete the two rows from `_prisma_migrations`.

## 5. Data
1. `npm run savers:seed`: adds the Sell More rates and settings for Australia. Never changes rows that exist. The rates have no
   start date yet, so nothing can be charged.
2. `npm run sites:backfill-market -- --dry-run`, read the counts, then `--apply`: gives existing sites their market and state.
   Sites it can't read stay empty; those businesses choose the state in their site details.

## 6. Files (S3)
Documents and invoices are private, under `sell-more/uploads/` (waiting for the check) and `sell-more/files/`.
- Block public access for `sell-more/*`. The app only gives out links that end after a few minutes.
- CORS: allow `PUT` and `GET` from the portal's address with the header `Content-Type`.
- A lifecycle rule may delete `sell-more/uploads/` after 2 days.

## 7. Stripe
1. On the existing **payments** webhook endpoint add `invoice.paid`, `invoice.payment_failed`, `invoice.voided`.
2. Invoice template: Saveful's legal name, ABN and address. An Australian tax invoice isn't valid without them.
3. Switch off Stripe's own retries for these invoices if the account retries by itself: Saveful tries again after 1, 3 and 7 days.
4. In test mode, once: pay, decline (card `4000 0000 0000 0341`), pay after the decline, credit, and a monthly invoice.

## 8. Switching on
1. Set `SELL_MORE_ENABLED=true` (or remove a `false`), restart, and look for `SELL_MORE_HEALTH` in the log within 15 minutes.
2. Admin portal → Sell More → Fees and settings → Australia: save the 10% commission and $99 monthly fee with a start date.
   Check the values with the client first; the change is in the history with your name.
3. Build the portal with its switch on.
4. **Pilot:** one seller and one buyer you know. They fill in the set-up, you approve them (this switches the seller's module on),
   they do scenario 1 of SPEC §15 with a small real order. Check the invoice in Stripe and the figures in Reports.
5. Wait for the first month end with the pilot before you approve many sellers: that is when the $99 top-up runs for the first time.

## 9. Switching off
- One business: Admin → Sell More → Businesses → Suspend. Its listings pause and open requests close; orders under way carry on.
- Everything: `SELL_MORE_ENABLED=false` and restart. All screens disappear and all jobs stop. Nothing is lost, but **deadlines pass
  while it is off**: when it comes back, late requests expire and deliveries older than 5 business days are confirmed at once. Tell
  buyers first if it takes longer than a day.
- Only the fees: in Admin → Charges, waive. Fees already collected are credited there, never in Stripe directly.

## 10. What to watch
Each is one JSON log line. Send an alarm for every line with `"alert":"SELL_MORE_`:

| Alert | Means | Do |
|---|---|---|
| `SELL_MORE_STOCK_MISMATCH` | Held or listed stock doesn't add up | Pause the listings it names; find the last change in `sell_more_listing_events`. A bug: tell a developer |
| `SELL_MORE_ORDERS_STUCK` | Requests or deliveries are past their time | The jobs don't run: check Redis and the worker |
| `SELL_MORE_NOTICES_STUCK` | Messages wait longer than 30 minutes | Check the email queue and the push service |
| `SELL_MORE_CHARGES_STUCK` | Fees wait longer than 2 hours | Check Stripe's status and the key |
| `SELL_MORE_INVOICE_MISMATCH` | Stripe and Saveful disagree about an invoice | Compare both; correct with waive or credit |
| `SELL_MORE_STATEMENT_NO_EMAIL` | A monthly invoice has nobody to go to | Fill in the business's contact address |

Also set an alarm when **no** `"event":"SELL_MORE_HEALTH"` line has come for 45 minutes: then the jobs are down and none of the
others can be written. Refused cards are not an alert: they are in Admin → Charges, and the seller is told.
