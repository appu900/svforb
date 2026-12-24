<!-- Synced copy of ~/Documents/saveful/savers-milestones/DEPLOYMENT.md. Edit the master, then run scripts/sync-docs.sh. -->

# Saveful Savers — deployment & configuration

Each repo's last milestone (S15, V8, BA10, A10, PF6, W4) completes its section here: migration names, exact
dashboard steps, rollback. Values are **never** written in this file: only names and where they are set.

## Rollout order
0. Per repo: QA milestone ✅ → pull request `feature/savers` → `main` (merge `main` in first, gate green) → deploy.
1. svforb: migrations (additive) → deploy with `SAVERS_ENABLED=false` → Stripe webhooks + Connect configured → flag on
   for staging, then production.
2. sv1: indexes created (savers collections) → deploy with `SAVERS_ENABLED=false` → keys exchanged with svforb → flag on
   → svforb `SV1_EVENTS_URL` set and svforb restarted (exact steps: "sv1 release (V8)").
3. Saveful-enterPrise + Saveful-Business: deploy with Savers flags off → turn on for pilot orgs.
4. saveful-app: store build with native modules (A0) → sv1 redesign rule `savers` with `minAppVersion`, allow list for the
   pilot → percent rollout.
5. saveful-india-web: deploy W-milestones → `SAVERS_ANALYTICS_ENABLED=true`.
Rollback: flip the flags off (no data loss); payments in flight continue to be processed by webhooks.

## Environment variables
Every repo has a `.env.example` at its root listing every variable its code reads, with a **Saveful Savers (new)**
section at the end. Copy it to `.env` (Next.js: `.env.local`; Expo builds: EAS environment variables on expo.dev) and
fill in. Values are never written in this file or in `.env.example`. Generate secrets with `openssl rand -base64 48`
(`SAVERS_CODE_ENC_KEY`: `openssl rand -base64 32`). Use different secrets for staging and production.

### Values that must match between repos
| What | Set in | Must equal | Breaks if not |
|---|---|---|---|
| sv1 → svforb key | svforb `INTERNAL_HMAC_KEYS` entry `"SV1_2026A": { "client": "SV1", "secret": S }` | sv1 `SVFORB_KEY_ID=SV1_2026A`, `SVFORB_HMAC_SECRET=S` | sv1 Savers calls → 401 `INTERNAL_AUTH_INVALID` |
| india-web → svforb key | svforb `INTERNAL_HMAC_KEYS` entry `"INDIA_WEB_2026A": { "client": "INDIA_WEB", "secret": S }` | india-web `SVFORB_ANALYTICS_KEY_ID=INDIA_WEB_2026A`, `SVFORB_ANALYTICS_HMAC_SECRET=S` | Savers analytics → 502 |
| svforb → sv1 events | svforb `SV1_HMAC_KEY_ID`, `SV1_HMAC_SECRET` | sv1 `SVFORB_EVENTS_KEY_ID`, `SVFORB_EVENTS_HMAC_SECRET` | events pile up as `FAILED`/`DEAD` in `outbox_events` |
| sv1 events URL | svforb `SV1_EVENTS_URL` | sv1 public base + `/internal/savers/events` (prod `https://backend.saveful.app/api/internal/savers/events`) | same as above |
| svforb public URL | svforb `SAVERS_PUBLIC_API_URL` (prod `https://s4b.saveful.app/api/v1`) | sv1 and india-web `SVFORB_INTERNAL_BASE_URL`; Saveful-enterPrise `NEXT_PUBLIC_API_BASE_URL`; Saveful-Business `EXPO_PUBLIC_API_BASE_URL` (non-prod builds) | Stripe return links and clients hit the wrong server |
| Portal origin | svforb `PORTAL_ORIGIN` = the deployed Saveful-enterPrise origin, no trailing slash | Saveful-Business `EXPO_PUBLIC_PORTAL_ORIGIN` | Stripe onboarding returns to the wrong site; backup-card link broken |
| Stripe account | svforb `STRIPE_SECRET_KEY` (`sk_…`) | saveful-app `EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY`, Saveful-enterPrise `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (`pk_…` of the **same account and mode**: test with test, live with live) | card setup / payments fail ("No such setupintent") |
| Stripe ephemeral key version (optional) | svforb `STRIPE_EPHEMERAL_KEY_API_VERSION` (unset = svforb's pinned Stripe API version) | the API version saveful-app's `@stripe/stripe-react-native` SDK expects | PaymentSheet refuses the customer / saved cards ("ephemeral key … API version") |
| Gift / nominee links (optional) | svforb `SAVERS_INVITE_URL_BASE` (unset = `https://admin.saveful.app/savers`) | the host + path saveful-india-web serves its Savers link fallback on (W3), and saveful-app's deep-link config (A7) | shared links open a 404 page instead of the app |
| sv1 admin key (existing) | sv1 `ADMIN_SERVICE_KEY` | india-web `SV1_ADMIN_SERVICE_KEY` | existing admin features |
Key rotation: add a second key id for the same client in `INTERNAL_HMAC_KEYS` (e.g. `SV1_2026B`), switch the caller,
then remove the old entry.

### Where each new value comes from
| Variable | Repo | From | Where to get it |
|---|---|---|---|
| `SAVERS_ENABLED` | svforb, sv1 | S0 / V0 | You choose: `false` on deploy, `true` per the rollout order |
| `PAYMENTS_PROVIDER` | svforb | S4 | `stripe` when deployed (`fake` is refused in production; tests only) |
| `STRIPE_PAYMENTS_WEBHOOK_SECRET` | svforb | S4 | Stripe dashboard → Developers → Webhooks → endpoint `…/api/v1/payments/webhook/stripe` → Signing secret |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | svforb | S4 | Same, endpoint `…/payments/webhook/stripe-connect` created with "Events on connected accounts" (its own secret) |
| `SAVERS_PUBLIC_API_URL` | svforb | S4 | svforb's public URL incl. `/api/v1` |
| `PORTAL_ORIGIN` | svforb | S4 | The deployed Saveful-enterPrise URL (origin only) |
| `PLATFORM_ADMIN_BOOTSTRAP_SECRET` | svforb | S0 | Generate; use once to create the first platform admin, then unset |
| `INTERNAL_HMAC_KEYS` | svforb | S6 | Generate one secret per client (≥ 16 characters; entries with a shorter secret or an unknown `client` are ignored and logged by key id); give each to the other repo (table above). Unset → every `/internal/*` call is 401 |
| `SV1_EVENTS_URL`, `SV1_HMAC_KEY_ID`, `SV1_HMAC_SECRET` | svforb | S6 | URL from sv1's deployment (full `https://…/api/internal/savers/events`; the signature covers its path); key id you choose (e.g. `SVFORB_2026A`); secret generated, shared with sv1. Any of the three unset → outbox rows stay `PENDING` (one warning logged) and go out once set |
| `STRIPE_EPHEMERAL_KEY_API_VERSION` | svforb | S7 | Optional. Leave unset unless saveful-app's Stripe React Native SDK needs a different API version than svforb's pinned one (then set it to the SDK's version, e.g. `2026-06-24.dahlia`) |
| `SAVERS_CODE_ENC_KEY` | svforb | S7 | Generate 32 bytes base64. **Never change** once orders exist (collection codes become unreadable) |
| `SAVERS_CODE_HMAC_PEPPER` | svforb | S7 | Generate. **Never change** once orders exist |
| `SAVERS_INVITE_URL_BASE` | svforb | S10a | Optional; unset = `https://admin.saveful.app/savers`. Set only if the gift/nominee landing moves (staging: the staging india-web host + `/savers`). No trailing slash needed |
| `SAVERS_MASTER_DIR` | svforb | S6 | Dev machine only (path to this folder), read only by `npm run savers:contract:write` from the shell; never set when deployed |
| `SVFORB_INTERNAL_BASE_URL`, `SVFORB_KEY_ID`, `SVFORB_HMAC_SECRET` | sv1 | V1 | From svforb (table above) |
| `SVFORB_EVENTS_KEY_ID`, `SVFORB_EVENTS_HMAC_SECRET` | sv1 | V3 | From svforb `SV1_HMAC_KEY_ID` / `SV1_HMAC_SECRET` |
| `SAVERS_DISCOVERY_NOTIFICATIONS_ENABLED` | sv1 | V6 | You choose |
| `SVFORB_INTERNAL_BASE_URL`, `SVFORB_ANALYTICS_KEY_ID`, `SVFORB_ANALYTICS_HMAC_SECRET`, `SAVERS_ANALYTICS_ENABLED` | saveful-india-web | W0 | From svforb (table above); flag you choose |
| `EXPO_PUBLIC_API_BASE_URL` | Saveful-Business | BA0 | Non-prod builds only (staging svforb URL) |
| `EXPO_PUBLIC_SAVERS_ENABLED` | Saveful-Business | BA0 | Dev only; launch is `SAVERS_LAUNCHED` + OTA update |
| `EXPO_PUBLIC_PORTAL_ORIGIN` | Saveful-Business | BA0 | = svforb `PORTAL_ORIGIN` |
| `EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY` | saveful-app | A0 | Stripe dashboard → Developers → API keys → Publishable key; Apple merchant id in `app.config.ts` |
| `NEXT_PUBLIC_SAVERS_ENABLED`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Saveful-enterPrise | PF0 / PF2 | Flag you choose; publishable key as above |
Unchanged existing variables (DB, Redis, Firebase, SMTP, AWS, Stripe secret key, …) keep their current values.

## Stripe dashboard (test first, then live)
- Connect enabled (Express, AU), branding, platform terms; payout schedule set per account by API (daily).
- Webhook endpoints: `https://s4b.saveful.app/api/v1/payments/webhook/stripe` (platform events:
  `setup_intent.succeeded` (S4, backup card), `payment_intent.succeeded` / `payment_intent.payment_failed` / `payment_intent.canceled` (S7b, consumer orders), `refund.updated` / `refund.failed` (S9, Savers refunds), `charge.dispute.*` (S9c); "Your account" scope, snapshot payload, API version `2026-06-24.dahlia` = svforb's pinned SDK version) and `/payments/webhook/stripe-connect` (Connect events:
  `account.updated`, `payout.paid`, `payout.failed`; "Connected accounts" scope, snapshot payload, same API version). Only these events are processed; others are ignored.
- Existing billing endpoint `https://s4b.saveful.app/api/v1/billing/webhook/stripe` (`STRIPE_WEBHOOK_SECRET`, "Your account"): `checkout.session.completed`, `customer.subscription.created|updated|deleted`, `invoice.paid`, `invoice.payment_succeeded`, `invoice.payment_failed`, `subscription_schedule.released|completed|canceled`.
- Apple Pay: merchant id + certificate; Google Pay enabled.

### Stripe test-mode check (S8b, staging)
1. With a test connected account onboarded (S4 check), pay for an order (S7b check) and collect it (swipe or staff
   handover) → within a minute a Transfer to the connected account appears in the dashboard (`transfer_group` = the
   order reference, metadata `payoutKey = payout:<orderId>`); `payouts.status = PROCESSING`; `ledger_entries` has
   CHARGE, FEE, COMMISSION, DONATION and TRANSFER rows for the order; amounts match SPEC §8.5 with Stripe's real fee.
2. Leave a paid order uncollected past window end + 30 min → order `NO_SHOW`, outbox `savers.order.no_show`, and a
   transfer as in 1.
3. Trigger a payout on the connected account (test mode: `Instant`/manual payout, or wait for the daily one) →
   `payout.paid` arrives on the Connect endpoint and the order's payout row becomes `PAID`.

### Stripe test-mode check (S7b, staging; needs sv1 V2 or a signed internal call)
1. Checkout (`POST /internal/savers/checkout`) → confirm the returned `clientSecret` with card `4242 4242 4242 4242`
   → within seconds `payment_intent.succeeded` arrives; `POST …/orders/:id/payment-status` shows
   `AWAITING_COLLECTION`; `outbox_events` has one `savers.order.paid`; `payment_records.feeMinor` = Stripe's fee.
2. Decline card `4000 0000 0000 9995` → `payment_failed` → `PAYMENT_FAILED` / `DECLINED`, units back on sale.
3. Leave a checkout unpaid for the reservation TTL (AU 10 min) → order `PAYMENT_FAILED` / `EXPIRED`, PaymentIntent
   canceled in the dashboard.

### Stripe test-mode check (S4, staging)
1. Set `STRIPE_PAYMENTS_WEBHOOK_SECRET` and `STRIPE_CONNECT_WEBHOOK_SECRET` from the two test-mode endpoints above
   (each endpoint has its own signing secret; the Connect one must be created with "Events on connected accounts").
2. As a business owner with Savers switched on at a site: `POST /savers/activation/payout-link` `{ "target": "PORTAL" }`,
   open `url`, finish Express onboarding with Stripe's test data (test bank `000123456`, BSB `110000`, ABN any valid).
3. Stripe redirects to `/savers/activation/stripe-return` → 302 to the portal page. Within seconds the
   `account.updated` webhook arrives and `GET /savers/activation` shows `payoutAccount.state: "DONE"`.
4. Backup card: `POST /savers/business-payment-method/setup`, confirm the client secret with card `4242 4242 4242 4242`
   → `setup_intent.succeeded` → `GET /savers/business-payment-method` shows `visa` / `4242`.
5. Dashboard → Webhooks: both endpoints show 200s; a resend shows `{"received":true,"duplicate":true}`.

## svforb migrations and rollback
Applied with `prisma migrate deploy` (never `migrate dev`/`reset`), in order. Rollback SQL is only for a failed
release before any real data exists; otherwise roll back by turning the flags off.

**Production migration safety (no data loss, nothing else affected).** Every svforb migration from
`20261213120000_savers_markets_fees_verification` onwards is additive, and `npm run migrations:check` (part of the gate)
fails the build otherwise. What reaches existing production tables is only: new nullable / defaulted columns
(`organisations.timezone`, `sites.marketCode`, `org_membership.canBuy/canSell`, `stripe_webhook_events.source`;
S16: `organisations.billingModel` default `PLAN`, `sites.billingCode`, `org_subscriptions.modulesBillingFrom`),
small indexes on `sites` and `stripe_webhook_events`, new enum values, backfills of the new columns only, and the
billing webhook unique index swap (new `(source, stripeEventId)` index created before the old one is dropped; billing
dedupe keeps working for the old and the new build). No column, row or table of Connect, MFC, Consolidated,
enterprise or billing is dropped, renamed, retyped or rewritten. New foreign keys point from new Savers tables to
existing ones (`ON DELETE RESTRICT`); no code hard-deletes organisations, sites or Connect listings.

Release steps (expand first, then deploy code):
1. Take a database snapshot / point-in-time-recovery marker right before (the rollback of last resort).
2. On the release machine: `npm run migrations:check` (must print "additive"), then `npx prisma migrate status`
   against production to see exactly which migrations are pending.
3. Run `npx prisma migrate deploy` **before** starting the new build. The old build keeps working on the new schema
   (it ignores new tables and columns), so there is no downtime window. Postgres 12+ is required (enum `ADD VALUE`
   inside the migration transaction); new columns with constant defaults are metadata-only on 11+ (no table rewrite).
4. Run it at a quiet hour: each `ALTER TABLE` on an existing table takes a short exclusive lock and waits for running
   queries on that table first. If it waits more than a few seconds, cancel and retry later; nothing is half-applied
   (each migration is one transaction).
5. Deploy the new build with `SAVERS_ENABLED=false`, check Connect / MFC / billing as usual, then turn Savers on.
6. Never run `migrate dev`, `migrate reset`, `db push` or seeds other than `savers:seed` against production.

| Milestone | Migration | Rollback |
|---|---|---|
| S7 | `20261219090000_savers_orders`: `savers_orders` (unique `reference`, `paymentIntentId`, `(purchaserId, idempotencyKey)`; CHECK on amounts), `savers_order_lines` (CHECK quantity ≥ 1, 0 < unit price < reference price), `order_events`, `stock_reservations` (CHECK units ≥ 1), `collection_codes`, `collection_authorisations`; 13 enum types | see below |
| S11a | `20261228090000_savers_remaining_connect`: `savers_connect_links` (unique `foodListingId`; index `(saversListingId)`; FKs to `savers_listings` and `food_listings`, both restrict), `savers_listings."quantityNoShowReleased"` (int, default 0), `food_outcomes."recipientOrganisationId"` (int, nullable) | see below |
| S11c | `20261229090000_savers_issues_recalls`: enums `SupportIssueReason`, `SupportIssueStatus`; tables `support_issues` (FKs to `savers_orders` and `consumers`, both restrict; partial unique one unresolved issue per order; indexes by org / site / status / consumer) and `savers_recalls`; `consumer_flags."reviewedAt"`, `"reviewedByUserId"` (nullable); indexes `savers_listings (organisationId, batchNumber)`, `savers_order_lines (batchNumber)` | see below |
| S12 | `20261230090000_savers_insights_indexes`: indexes `savers_listings (organisationId, collectionStart)`, `savers_orders (organisationId, collectionStart)`, `savers_orders (organisationId, cancelledAt)` (insights and payments, B17–B23). Indexes on Savers tables only; no data changes | see below |
| S13 | `20261231090000_savers_statements`: new table `savers_statements` (monthly statements, B.11) with unique `(organisationId, period, currency)` and two indexes. New table only, no foreign keys, nothing existing changes | see below |
| S13 follow-up | `20261231100000_savers_statement_recipients`: `savers_statements.emailedTo TEXT[] DEFAULT '{}'` (who already got a statement email, so a retry after a partial failure skips them). One defaulted column on a Savers table | see below |
| S14a | `20270101090000_savers_recurring_rules`: tables `recurring_listing_rules` (unique `publicId`, `(organisationId, idempotencyKey)`; indexes `(active, generateAt)` for the generator, `(organisationId, siteId)`, `(siteId)`, `(productId)`; FKs to `sites` (cascade) and `products` (set null)) and `recurring_listing_occurrences` (unique `(ruleId, occurrenceDate)` = exactly one listing per rule and day; indexes `(status, collectionEnd)`, `(listingId)`; FKs to the rule (cascade) and `savers_listings` (set null)); enum `RecurringOccurrenceStatus`; `ListingDeclarationKind` gains `RECURRING`. New tables + one enum value; nothing existing changes | see below |
| S14b | `20270101100000_savers_bulk_site_defaults`: tables `site_savers_defaults` (unique `siteId`, FK `sites` cascade; Savers default window, instructions and hours, kept apart from Connect's `sites.collection*` columns, which are only read) and `savers_bulk_listing_requests` (unique `(organisationId, idempotencyKey)`, index `(createdAt)`); enum `SaversBulkRequestStatus`. New tables only | see below |
| S14c | `20270101110000_savers_notification_prefs_import_jobs`: tables `business_notification_preferences` (unique `(userId, type)`) and `product_import_jobs` (unique `publicId`, `(organisationId, idempotencyKey)`; index `(status, createdAt)`; for PB1's CSV import); enum `ProductImportStatus`. New tables only, no foreign keys | see below |
| S16 | `20270102100000_s16_module_billing`: enum `BillingModel`; `organisations.billingModel` (NOT NULL DEFAULT `'PLAN'`, metadata-only), nullable `sites.billingCode` (varchar 40), `site_modules.offFrom` (+ index), `org_subscriptions.modulesBillingFrom`; tables `module_billing_products` (unique `key`, index `organisationId`) and `billing_payment_notices` (unique `(stripeInvoiceId, kind, attempt)`, index `(organisationId, createdAt)`). No foreign keys, no backfill, no existing value changes | see below |
| Own category | `20270104100000_savers_custom_category`: nullable `products.customCategory` and `savers_listings.customCategory` (text). No backfill, no index, no existing value changes. Run it **before** the new build starts: the new build reads both columns | `ALTER TABLE "products" DROP COLUMN "customCategory"; ALTER TABLE "savers_listings" DROP COLUMN "customCategory";` |
| S10b | `20261227090000_savers_consumer_order_views`: index `savers_orders (purchaserId, status, collectionStart)` (My Orders) | see below |
| S10a | `20261226090000_savers_invites_ratings`: `collection_invites` (unique `publicId`, `tokenHash`; indexes `(orderId, status)`, `(status, expiresAt)`, `(acceptedByConsumerId, status)`; FKs to `savers_orders` (cascade) and `consumers` (set null)), `item_ratings` (unique `(orderLineId, consumerId)`; index `(consumerId)`; written from S10b); index `savers_orders (fulfilmentType, status, collectionStart)`; 2 enum types | see below |
| S9c | `20261225090000_savers_disputes_reconciliation`: `disputes` (unique `providerDisputeId`; indexes `(orderId, status)`, `(status, createdAt)`; FK to `savers_orders`; CHECK amount ≥ 0), `reconciliation_runs` (unique `day`; index `(status, day)`; CHECK counts ≥ 0); `AdminTaskType` gains `DISPUTE_OPENED`; 2 enum types | see below |
| S9b | `20261224090000_savers_closure_charges`: `site_closures` (unique `(siteId, localDate)`), `business_charge_recoveries`, `business_charge_collections` (unique `idempotencyKey`, `providerPaymentId`), `admin_tasks` (partial unique `admin_tasks_open_key` on `(type, ref)` where `OPEN`); `payouts.nettedMinor`, `business_charges.recoveredMinor` / `collectionId` + indexes; `RefundReason` gains `STOCK_GONE`; CHECKs on the new amounts; 5 enum types | see below |
| S9a | `20261223090000_savers_refunds`: `refunds` (unique `providerRefundId`, `idempotencyKey`; indexes `(orderId, createdAt)`, `(status, updatedAt)`; CHECK amount > 0), `business_charges` (unique `refundId`; indexes `(organisationId, status, createdAt)`, `(orderId)`; CHECK amount ≥ 0); 3 enum types | see below |
| S8b | `20261222090000_savers_no_show_payouts`: `savers_orders.noShowConsumerId` + indexes `(status, collectionEnd)`, `(payoutState, updatedAt)`, `(noShowConsumerId, noShowAt)`; partial unique `consumer_flags_open_key` on `(consumerId, reason)` where `OPEN` | see below |
| S8a | `20261221090000_savers_collections`: `food_outcomes` (unique `(sourceType, sourceId, pathway)`; CHECK units ≥ 1, weight ≥ 0), `payouts` (unique `idempotencyKey`, `providerTransferId`; partial unique `payouts_order_payout_key` on `orderId` where `kind = PAYOUT`; CHECK amount ≥ 0, attempts ≥ 0), `ledger_entries`, `consumer_flags` (CHECK count ≥ 1); `savers_orders.redemptionIdempotencyKey` + index `(siteId, collectedAt)`; 6 enum types | see below |
| S7b | `20261220090000_savers_payments`: `savers_orders.paymentFailureReason` (new enum `PaymentFailureReason`), partial unique index `collection_codes_site_active_key` on `(siteId, codeHash)` where `ACTIVE` | see below |
| S6 | `20261218090000_savers_internal_api`: `consumers` (unique `consumerRef`) | see below |
| S5 | `20261217090000_savers_listings`: `savers_listings` (GIST index on `location`, partial index on LIVE rows, CHECKs on quantities, prices and window), `listing_declarations`, `listing_events`, `outbox_events` | see below |
| S4 | `20261216090000_savers_activation_payments`: `savers_activations`, `savers_sites`, `payout_accounts`, `payment_records`, `business_payment_methods`; `stripe_webhook_events.source` (default `BILLING`), unique key moved from `(stripeEventId)` to `(source, stripeEventId)` | see below |

S4 rollback (the old unique index can only come back once no event id is stored under two sources):
```sql
DELETE FROM stripe_webhook_events WHERE source <> 'BILLING';
CREATE UNIQUE INDEX "stripe_webhook_events_stripeEventId_key" ON stripe_webhook_events("stripeEventId");
DROP INDEX "stripe_webhook_events_source_stripeEventId_key";
ALTER TABLE stripe_webhook_events DROP COLUMN source;
DROP TABLE business_payment_methods, payment_records, payout_accounts, savers_sites, savers_activations;
DROP TYPE "StripeWebhookSource", "SaversActivationStatus", "PaymentProviderKey", "PaymentRecordStatus";
DELETE FROM _prisma_migrations WHERE migration_name = '20261216090000_savers_activation_payments';
```
Deploy the previous svforb build **before** running it (the S4 billing webhook code filters on `source`).

S16 rollback (only if no organisation has opted in: `SELECT count(*) FROM organisations WHERE "billingModel" = 'MODULES'`
must be 0; deploy the PB2 build first). Otherwise keep the schema and roll back the build only (see S16 above):
```sql
DROP TABLE billing_payment_notices, module_billing_products;
ALTER TABLE org_subscriptions DROP COLUMN "modulesBillingFrom";
ALTER TABLE site_modules DROP COLUMN "offFrom";
ALTER TABLE sites DROP COLUMN "billingCode";
ALTER TABLE organisations DROP COLUMN "billingModel";
DROP TYPE "BillingModel";
DELETE FROM _prisma_migrations WHERE migration_name = '20270102100000_s16_module_billing';
```

S5 rollback (run before S4's; deploy the S4 build first):
```sql
DROP TABLE listing_events, listing_declarations, savers_listings, outbox_events;
DROP TYPE "SaversListingStatus", "FoodDateType", "PauseReason", "ListingDeclarationKind", "OutboxStatus";
DELETE FROM _prisma_migrations WHERE migration_name = '20261217090000_savers_listings';
```
S5 adds the BullMQ queue `savers-listings` (prefix `{svforb}`): delayed go-live / end / expiring-notice jobs and a
repeatable 5-minute sweep (`savers-listing-sweep`). No new environment variables. Outbox rows accumulate as
`PENDING` until S6's dispatcher is deployed.

S6 rollback (run before S5's; deploy the S5 build first):
```sql
DROP TABLE consumers;
DELETE FROM _prisma_migrations WHERE migration_name = '20261218090000_savers_internal_api';
```
S6 adds the BullMQ queue `savers-outbox` (prefix `{svforb}`): a repeatable 5-second tick (`savers-outbox-tick`) plus a
nudge after each outbox insert. The dispatcher sends `PENDING`/`FAILED` rows to `SV1_EVENTS_URL` in signed batches of
≤ 50; failures back off 1 m → 6 h and the 12th failure makes the row `DEAD` with the error log
`{"alert":"SAVERS_OUTBOX_DEAD",…}` (alert on it). Rows written before S6 (S5's `PENDING` listing events) are sent on
first deploy once the three `SV1_*` variables are set; sv1 must be able to receive them (V3) or they will go `DEAD` and
need a replay (`POST /admin/savers/outbox/:eventId/replay`). New routes: `/internal/savers/*` (HMAC, sv1) and
`/admin/savers/outbox/:id/replay` (platform admin), both 404 while `SAVERS_ENABLED=false`.

S7b rollback (run before S7's; deploy the S7a build first):
```sql
DROP INDEX "collection_codes_site_active_key";
ALTER TABLE savers_orders DROP COLUMN "paymentFailureReason";
DROP TYPE "PaymentFailureReason";
DELETE FROM _prisma_migrations WHERE migration_name = '20261220090000_savers_payments';
```
S7b adds the BullMQ queue `savers-orders` (prefix `{svforb}`): a delayed `order.expire_reservation` job per checkout
(at `reservationExpiresAt`) and a repeatable 1-minute sweep (`savers-order-expiry-sweep`). `SAVERS_CODE_ENC_KEY` and
`SAVERS_CODE_HMAC_PEPPER` must be set before the first paid order: without them the paid webhook job fails and
retries (the order stays `PENDING_PAYMENT` and then expires; set them and the retry or the app's payment-status
confirms it). New routes: `POST /internal/savers/orders/:publicId/payment-status`, `GET` and
`DELETE /internal/savers/payment-methods[/:id]` (HMAC, sv1). Late payment after expiry with the offer gone is refunded
in full automatically (order `PAYMENT_FAILED` / `STOCK_GONE`); watch the logs for `savers late payment refunded`.

S8c: no migration and no new environment variables. Deploy notes:
- Socket.io namespace `/savers` on the API host (path `/socket.io`, as the existing `/listings`): the load balancer
  must pass WebSocket upgrades (it already does for `/listings`). Browser origins come from the existing
  `SOCKET_CORS_ORIGINS` (include the portal origin).
- Each svforb process opens one extra Redis connection, subscribed to `savers:realtime:db<N>` (N = the Redis
  database): events published by any process (HTTP or a queue job) reach sockets on every process. Redis must allow
  PUBLISH/SUBSCRIBE (managed Redis does by default). If Redis is down, events reach only the same process; the apps
  keep polling every 15 s.
- `savers-orders` queue gains a delayed `order.window_starting` job per site and window start (15 min before; push
  `SAVERS_WINDOW_STARTING`).
- Rollback: deploy the S8b build; nothing to undo in the database.

S11c rollback (run before S11a's; deploy the S11b build first). Reported issues and recall records are lost; orders
cancelled by a recall stay cancelled and refunded.
```sql
DROP TABLE support_issues;
DROP TABLE savers_recalls;
DROP TYPE "SupportIssueStatus";
DROP TYPE "SupportIssueReason";
ALTER TABLE consumer_flags DROP COLUMN "reviewedAt", DROP COLUMN "reviewedByUserId";
DROP INDEX "savers_listings_organisationId_batchNumber_idx";
DROP INDEX "savers_order_lines_batchNumber_idx";
DELETE FROM _prisma_migrations WHERE migration_name = '20261229090000_savers_issues_recalls';
```
- S11c adds routes (404 while `SAVERS_ENABLED=false`): business `GET /savers/issues`, `POST /savers/issues/:id/reply`,
  `/accept-refund`, `POST /savers/recalls`; admin `POST /admin/savers/recalls`; sv1 (HMAC)
  `POST /internal/savers/uploads/presign`, `POST /internal/savers/orders/:publicId/issues`. New outbox event types
  `savers.issue.updated` and `savers.recall.issued` (sv1 V3/V5 handle them); new business push `SAVERS_ISSUE_RAISED`.
  No new environment variables.
- **Issue photos are private.** They are uploaded to the existing `AWS_S3_BUCKET` under `savers/issues/` and read only
  through 15-minute presigned links. Before go-live, check the bucket policy: if it makes objects public (product
  photos are read by plain URL), exclude `savers/issues/*` from that public-read rule. The svforb IAM user also needs
  `s3:GetObject` on `savers/issues/*` (it already has `PutObject`).
- A recall removes the batch's listings, cancels and refunds every order still awaiting collection (refunds through
  the existing refund queue) and alerts all buyers. It is audited (`SAVERS_RECALL_ISSUED`,
  `SAVERS_RECALL_ISSUED_BY_SAVEFUL`).

S13 rollback (deploy the S12 build first). Loses only the stored statements (they can be written again from the
orders: the job recreates any month it finds missing for the last month only, so older months would need a one-off
run); nothing else changes.
```sql
DROP TABLE savers_statements;
DELETE FROM _prisma_migrations WHERE migration_name IN ('20261231090000_savers_statements', '20261231100000_savers_statement_recipients');
```
To roll back only the S13 follow-up (deploy `ae7366d` first): `ALTER TABLE savers_statements DROP COLUMN "emailedTo";`
and delete its `_prisma_migrations` row. Nothing else in the follow-up needs SQL.
- **S13 follow-up (2026-12-14), behaviour changes to know about:**
  - Collecting a Savers order made from a saved product now takes its units out of stock on hand (StockMovement
    `SOLD`, ref = the order). Before, sold units stayed "listed" for ever and stock on hand never went down.
  - Account deletion now replaces the customer's support-issue text and deletes their issue photos. **Manual:** the
    svforb IAM user needs `s3:DeleteObject` on `savers/issues/*`. Without it the deletion still completes and each
    photo key is logged (`savers anonymise: issue photo not deleted`) for removal by hand.
  - The hourly `listing.donation_outcome_sweep` job also records Make Food Count `CLAIM_COLLECTED` events for Connect
    claims collected by paths that skip the hook (driver pickups, Consolidated completion, the claims-list heal), for
    claims collected in the last 14 days and at least 10 minutes ago, once each. On the first run after deploy it
    fills in up to 14 days of missed events (200 claims an hour). MFC record timelines gain those rows; nothing else
    changes. Log: `Food record hook sweep: N collected claim(s) recorded`.
  - Insights and analytics reads are capped at 6 database connections at once per instance (the pool has 20), so
    dashboards can never starve checkout or collection; extra reads queue for a moment.
S14 rollback (deploy the S13 build first). Loses only recurring rules and their history, saved Savers site defaults,
bulk request records, notification preferences (everyone goes back to push) and import jobs; listings already made stay.
The `RECURRING` value of `ListingDeclarationKind` cannot be dropped in Postgres and is harmless to leave.
```sql
DROP TABLE recurring_listing_occurrences; DROP TABLE recurring_listing_rules; DROP TYPE "RecurringOccurrenceStatus";
DROP TABLE site_savers_defaults; DROP TABLE savers_bulk_listing_requests; DROP TYPE "SaversBulkRequestStatus";
DROP TABLE business_notification_preferences; DROP TABLE product_import_jobs; DROP TYPE "ProductImportStatus";
DELETE FROM _prisma_migrations WHERE migration_name IN ('20270101090000_savers_recurring_rules',
  '20270101100000_savers_bulk_site_defaults', '20270101110000_savers_notification_prefs_import_jobs');
```
- **S14 (listing efficiency & preferences), what changes in production:**
  - New repeatable job `listing.recurring_sweep` (every 5 minutes, fixed job id `savers-recurring-sweep`) on the
    existing `savers-listings` queue. It generates each recurring listing 24 h before its window (site timezone), auto-
    publishes it when the rule's declaration is under 7 days old, otherwise pushes `SAVERS_RECURRING_CONFIRM`, and
    removes drafts still unconfirmed when their window ends. Safe on several instances (row locks with SKIP LOCKED,
    unique `(ruleId, occurrenceDate)`); at most 200 rules per pass, the next pass continues. Idle cost: one indexed query.
  - New business push type `SAVERS_RECURRING_CONFIRM` (deep link `savefulbusiness://savers/listings/<id>`); copy DRAFT.
  - Business notifications now honour each user's preference per type (push / email / both / off; default push).
    Email goes through the existing mailer (`EmailQueueService.sendSaversNotification`), no new provider or env var.
  - **Manual before release:** upload the 9 standard Savers images (one per category) to the existing `AWS_S3_BUCKET`
    at `savers/standard-images/{sandwiches-wraps,bakery,fruit-veg,dairy-eggs,meat-seafood,prepared-meals,pantry,drinks,other}.jpg`
    (public-read like product photos). `GET /savers/taxonomy` lists them from release; until uploaded the app would
    show broken images. Remove a key from `SAVERS_STANDARD_IMAGE_KEYS` to hide a category's image.
  - New routes (business JWT, 404 while `SAVERS_ENABLED=false`): `GET/POST/PATCH/DELETE /savers/recurring-rules`,
    `POST /savers/listings/:id/confirm`, `POST /savers/listings/bulk`, `GET/PUT /savers/sites/:siteId/settings`,
    `GET/PUT /savers/notification-preferences`. No new environment variables.
- **PB1 (portal D-tabs, exports, product CSV import), what changes in production:** no migration (the
  `product_import_jobs` table came with S14c). New routes (business JWT, 404 while `SAVERS_ENABLED=false`):
  `GET /savers/insights/{outcomes,needs-attention,sites}`, `GET /savers/insights/:section/export.csv`
  (`overview|outcomes|sites|customers|donations|listings`), `GET /savers/payments/export.csv`,
  `POST /savers/products/import` (multipart, ≤ 2 MB, ≤ 2,000 rows) and `GET /savers/products/import/:jobId`.
  `prior=true` is accepted on overview, customers, donations, payments, outcomes and sites. Imports run as
  `savers-product-import` jobs on the existing `savers-listings` queue (job id `savers-product-import-<id>`, one attempt);
  the existing 5-minute `listing.sweep` also restarts an import whose enqueue was lost (QUEUED > 2 min) or whose worker
  stopped (RUNNING, untouched for 10 min). The uploaded CSV is kept in the job row only until it finishes. Exports are
  capped at 50,000 rows (the header comment says `truncated=…` when cut). No new environment variables.
- **PB2 (Saveful admin APIs), what changes in production:** no migration. New platform-admin routes under
  `/admin/savers/` (overview, businesses + suspend/unsuspend, listings + remove, markets + settings + history, orders +
  cancel/refund, issues + propose/resolve, flags + review); 404 while `SAVERS_ENABLED=false`. Market setting changes are
  new rows only (effective from tomorrow or later), so a release never changes a live rate by itself. No new jobs or
  environment variables.
- **S16 (module billing), what changes in production:** one additive migration `20270102100000_s16_module_billing`:
  enum `BillingModel`; `organisations.billingModel` NOT NULL DEFAULT `'PLAN'` (metadata-only on PostgreSQL 11+, no
  table rewrite, every existing org reads PLAN); nullable `sites.billingCode` VARCHAR(40), `site_modules.offFrom`,
  `org_subscriptions.modulesBillingFrom`; new tables `module_billing_products`, `billing_payment_notices`; indexes on
  the new columns only. The old build ignores all of it. **PLAN organisations are unchanged**: no job or route touches
  them, except that a failed subscription payment now emails + pushes the org admins once per Stripe attempt ("Your
  Saveful payment didn't go through…") and a payment after a failure sends "Payment received, thanks" — this is live
  for every plan org on deploy (client Q3; DRAFT copy). PAST_DUE access is unchanged. New routes (404 while
  `SAVERS_ENABLED=false`): `POST /billing/modules/switch`, `PUT /admin/sites/:siteId/billing-code`,
  `POST /admin/organisations/:orgId/billing/modules-switch`, `GET /admin/billing/past-due`. Jobs: none new — the
  existing 5-minute `listing.sweep` applies due switch-offs (DB only) and the hourly
  `listing.donation_outcome_sweep` reconciles MODULES orgs with Stripe (never charges). Stripe: the existing billing
  webhook must send `invoice.payment_failed`, `invoice.paid`/`invoice.payment_succeeded`,
  `customer.subscription.updated`, `subscription_schedule.released|completed|canceled` (all already handled). No new
  environment variables. Rollback: redeploy the previous build; MODULES orgs keep their Stripe items and are billed
  correctly by Stripe, but switches no longer resync items until S16 is back (avoid opt-ins right before a rollback).
- S13 adds `GET /savers/statements`, `GET /savers/statements/:id/export.csv` (business JWT) and
  `GET /internal/analytics/savers/{kpis,sales-series,order-outcomes,by-market,businesses,purchasers,export.csv}`
  (HMAC, client `INDIA_WEB`); all 404 while `SAVERS_ENABLED=false`. No new environment variables: saveful-india-web
  needs its own `INDIA_WEB` key in `INTERNAL_HMAC_KEYS` (`{"INDIA_WEB_2026A":{"client":"INDIA_WEB","secret":"…"}}`,
  32+ random bytes) before it can call; the same key id and secret go into india-web's server env.
- New hourly job `statements.monthly` on the existing `savers-payouts` queue. From the 1st of each month in each
  activated organisation's timezone it writes last month's statement (one per currency with activity) and emails the
  organisation's admins with the CSV attached, through the existing email queue and mailer (no new provider). A failed
  email is retried hourly for 7 days. Statement email copy is DRAFT until approved. Cost: about 1 s of database
  time per organisation-month at 32k orders (local), once a month; the other hours each organisation costs one
  indexed lookup.

S12 rollback (deploy the S11c build first; nothing is lost, only three indexes):
```sql
DROP INDEX "savers_listings_organisationId_collectionStart_idx";
DROP INDEX "savers_orders_organisationId_collectionStart_idx";
DROP INDEX "savers_orders_organisationId_cancelledAt_idx";
DELETE FROM _prisma_migrations WHERE migration_name = '20261230090000_savers_insights_indexes';
```
- The indexes are on Savers tables only (empty in production until Savers launches), so the migration is instant and
  locks nothing Connect, MFC, Consolidated, enterprise or billing use. If Savers already holds a lot of data when it
  runs, `CREATE INDEX` blocks writes to `savers_orders` / `savers_listings` while it builds (seconds at 200k orders):
  run it at a quiet hour like every other migration.
- S12 adds read-only routes (404 while `SAVERS_ENABLED=false`): `GET /savers/insights/overview`, `/sales-activity`,
  `/types`, `/top-sellers`, `/customers`, `/donations`, and `GET /savers/payments`. No new environment variables, jobs
  or events. Each insights read runs in a short read-only transaction with `SET LOCAL jit = off` (no server setting
  changes). Performance (local, 200k orders, 90-day enterprise query): p95 ≤ 310 ms per endpoint
  (`npm run savers:perf-fixtures`, local test DB only).

S11b: no migration, no new environment variables, jobs or events. `GET /mfc/insights` gains an additive `savers` field
(null unless the organisation activated Savers); the existing app and portal ignore unknown fields. Rollback: deploy
the S11a build.

S11a rollback (run before S10b's; deploy the S10b build first). Connect listings created by Donate now stay in
Connect as ordinary listings; their link to the Savers listing and any outcome recipient are lost.
```sql
DROP TABLE savers_connect_links;
ALTER TABLE savers_listings DROP COLUMN "quantityNoShowReleased";
ALTER TABLE food_outcomes DROP COLUMN "recipientOrganisationId";
DELETE FROM _prisma_migrations WHERE migration_name = '20261228090000_savers_remaining_connect';
```
- S11a adds four business routes (JWT; 404 while `SAVERS_ENABLED=false`): `GET /savers/listings/:id/remaining`,
  `POST /savers/listings/:id/relist`, `/donate` (Idempotency-Key) and `/close`. No new environment variables or
  outbox event types (a relist sends the existing `savers.listing.published` with `isRelist: true`).
- Donate now creates a Saveful Connect listing through the existing Connect code: it is offered to charities, notified
  and expired by the existing `listings` queue, like a listing made in the Connect app. svforb's Savers module now
  loads the Connect listing module (no new queue).
- `ClaimsService` (Connect "mark collected") also records the Savers donation outcome after the MFC hook; it logs and
  never fails a collection. Claims collected other ways (driver pickups, the claims-list repair) are picked up by a
  new repeatable job on the `savers-listings` queue, `listing.donation_outcome_sweep` (every hour, jobId
  `savers-donation-outcome-sweep`).
- `StockService.release` accepts a movement type (relist writes `RELISTED`); a tracked product's donation writes
  `WITHDRAWN` (Savers) → `LISTED` (Connect) → `DONATED` (Connect) and lowers stock on hand.

S10b rollback (run before S10a's; deploy the S10a build first). Ratings written meanwhile stay in `item_ratings`
(S10a keeps the table); anonymised consumers stay anonymised.
```sql
DROP INDEX "savers_orders_purchaserId_status_collectionStart_idx";
DELETE FROM _prisma_migrations WHERE migration_name = '20261227090000_savers_consumer_order_views';
```
- S10b adds four internal routes for sv1 (HMAC + `X-Saveful-Consumer`; 404 while `SAVERS_ENABLED=false`):
  `GET /internal/savers/orders`, `GET /internal/savers/orders/:publicId`, `PUT /internal/savers/order-lines/:lineId/rating`,
  `POST /internal/savers/consumers/anonymise`. No new environment variables, jobs or events.
- Anonymise (account deletion) calls Stripe: it detaches the consumer's saved cards and refunds their upcoming orders
  still before the cut-off (`savers.order.cancelled` / `savers.order.refunded` go to sv1 for a user it is deleting).
  Deploy with sv1 V7 (which calls it before deleting the user and retries when svforb is down). A failure part-way
  leaves `anonymisedAt` unset; the retry finishes the rest.

S10a rollback (run before S9c's; deploy the S9c build first). Orders keep the `fulfilmentType` and `giftState` the
invites set (both columns predate S10a).
```sql
DROP TABLE item_ratings, collection_invites;
DROP INDEX "savers_orders_fulfilmentType_status_collectionStart_idx";
DROP TYPE "CollectionInviteKind", "CollectionInviteStatus";
DELETE FROM _prisma_migrations WHERE migration_name = '20261226090000_savers_invites_ratings';
```
- S10a adds five internal routes for sv1 (HMAC + `X-Saveful-Consumer`; 404 while `SAVERS_ENABLED=false`):
  `POST /internal/savers/orders/:publicId/invites`, `POST /internal/savers/invites/:inviteId/revoke`,
  `GET /internal/savers/invites/resolve`, `POST /internal/savers/invites/accept`, `POST /internal/savers/invites/decline`.
- Share links are `${SAVERS_INVITE_URL_BASE}/gift/{token}` and `/collect/{token}` (default base
  `https://admin.saveful.app/savers`). saveful-india-web W3 must serve that path (fallback page) and the app's
  universal/app links must open it. Only the SHA-256 of a token is stored: a lost link cannot be recovered, the
  purchaser makes a new one.
- `savers-orders` queue gains a repeatable job `order.gift_sweep` (every minute, job id `savers-order-gift-sweep`):
  expires READY invites at `collectionEnd + no-show grace` (outbox `savers.gift.updated` EXPIRED for an unclaimed
  gift on an order that was not cancelled) and sends one `savers.gift.reminder_due` per GIFT order still unclaimed
  60 min before its window (only orders bought before that mark).
- New outbox events `savers.gift.updated` (ACCEPTED, DECLINED, EXPIRED) and `savers.gift.reminder_due`: sv1 V5 must
  accept them before `SAVERS_ENABLED` is on for consumers, or they pile up as `FAILED`.
- Paying a checkout with `fulfilmentType GIFT` now sets `giftState UNCLAIMED`; redeeming an accepted gift sets
  `giftState COLLECTED` (no extra event: `savers.order.collected` covers it).

S9c rollback (run before S9b's; deploy the S9b build first). `AdminTaskType` keeps `DISPUTE_OPENED` (Postgres cannot
drop an enum value; harmless to the S9b build).
```sql
DROP TABLE reconciliation_runs, disputes;
DROP TYPE "DisputeStatus", "ReconciliationStatus";
DELETE FROM _prisma_migrations WHERE migration_name = '20261225090000_savers_disputes_reconciliation';
```
S9c adds no environment variables and no routes.
- Disputes: the platform webhook endpoint must receive all `charge.dispute.*` events (`created`, `updated`,
  `funds_withdrawn`, `funds_reinstated`, `closed`); each one re-reads the dispute from Stripe. A dispute on a Savers
  charge creates a `disputes` row and an `admin_tasks` row `DISPUTE_OPENED` (ref `dispute:{id}`), and records Stripe's
  balance movements in the ledger (`DISPUTE_WITHDRAWN`, `DISPUTE_FEE`, `DISPUTE_REINSTATED`, `DISPUTE_FEE_RETURNED`;
  Saveful absorbs the fee). Disputes on other charges are ignored.
- While a dispute is open the order's payout is held (`failureCode = DISPUTED`; the sweep skips it). Won (or an
  inquiry closed) → the payout is released. Lost → after the transfer, the business share is reversed (key
  `dispute:{id}`), capped at what the transfer still holds, the rest a `DISPUTE_LOST` business charge; before the
  transfer, the business is not paid (`payoutState NOT_DUE`, payout row `FAILED` / `DISPUTE_LOST`) and any charges
  netted from it are owed again. The business is not notified (internal for now).
- `savers-payouts` queue gains an hourly repeatable job `reconciliation.daily` (`savers-reconciliation`): once per UTC
  day it compares the previous day's Stripe balance transactions (charges, refunds, transfers, transfer reversals,
  dispute movements) with Savers records, both ways, and stores a `reconciliation_runs` row (`OK`, `MISMATCH` or
  `FAILED`; a failed run is retried on the next hour). Charges of other products on the same Stripe account are not
  Savers (no `SV-` transfer group) and are skipped.
- Logs to alert on: `{"alert":"RECONCILIATION_MISMATCH",…}` (one per mismatch: kind, ref, problem `AMOUNT` / `FEE` /
  `STATUS` / `MISSING_IN_SAVERS` / `MISSING_AT_PROVIDER`), `savers reconciliation failed` (error), `savers dispute
  opened` / `savers dispute lost` (warn).

S9b rollback (run before S9a's; deploy the S9a build first). Postgres cannot drop an enum value: `RefundReason`
keeps `STOCK_GONE` (harmless to the S9a build).
```sql
DROP TABLE admin_tasks, site_closures, business_charge_recoveries;
ALTER TABLE business_charges DROP CONSTRAINT "business_charges_recovered_check", DROP COLUMN "collectionId", DROP COLUMN "recoveredMinor";
DROP INDEX IF EXISTS "business_charges_status_createdAt_idx";
DROP TABLE business_charge_collections;
ALTER TABLE payouts DROP CONSTRAINT "payouts_netted_check", DROP COLUMN "nettedMinor";
DROP TYPE "BusinessChargeRecoveryMethod", "BusinessChargeCollectionStatus", "StoreClosureReason", "AdminTaskType", "AdminTaskStatus";
DELETE FROM _prisma_migrations WHERE migration_name = '20261224090000_savers_closure_charges';
```
S9b charges businesses: deploy it with the saved business payment method flow (S4) live. No new environment
variables.
- New routes: `GET /savers/sites/:siteId/close-preview`, `POST /savers/sites/:siteId/close-today` (business JWT,
  SITE_ADMIN or above; 404 while `SAVERS_ENABLED=false`).
- Payouts now subtract the organisation's open business charges (oldest first, never below 0; `payouts.nettedMinor`,
  ledger `BUSINESS_CHARGE_NETTED`). A payout fully used up is marked PAID without a transfer.
- `savers-payouts` queue gains an hourly repeatable job `business-charges.collect` (`savers-business-charges`): charges
  open 30 days are charged together off-session to the organisation's saved payment method, at most once per
  organisation, currency and UTC day (idempotency key `business-charges:{orgId}:{currency}:{date}`; Stripe metadata
  `source = saveful-savers-business-charge`, never routed as an order payment). Direct debits that are still
  `processing` are re-read hourly. On first deploy no charge is 30 days old yet.
- Refund money effects changed (fixes): a payout uses only refunds Stripe confirmed; a refund never edits a PAYOUT row
  (a later refund reverses the difference, after the transfer if it is in flight); a reversal is capped at what the
  transfer still holds and the rest becomes a `REVERSAL_SHORTFALL` business charge; the S7b stock-gone refund is now a
  `refunds` row with ledger rows.
- Logs to alert on: `{"alert":"SAVERS_BUSINESS_CHARGE_FAILED",…}` (error: the saved method was declined or missing; an
  `admin_tasks` row `BUSINESS_CHARGE_FAILED` is open for the organisation, retried daily).

S9a rollback (run before S8b's; deploy the S8c build first):
```sql
DROP TABLE business_charges, refunds;
DROP TYPE "RefundReason", "RefundStatus", "BusinessChargeStatus";
DELETE FROM _prisma_migrations WHERE migration_name = '20261223090000_savers_refunds';
```
S9a moves money back to consumers: deploy it only with the platform webhook endpoint receiving `refund.updated` and
`refund.failed` (listed above). No new environment variables.
- New routes: `GET /internal/savers/orders/:publicId/cancel-preview`, `POST /internal/savers/orders/:publicId/cancel`
  (HMAC, sv1; 404 while `SAVERS_ENABLED=false`). Socket `/savers` gains `order.cancelled`; push
  `SAVERS_ORDER_CANCELLED` (consumer and admin cancels).
- `savers-payouts` queue gains a `refund.execute` job (a refund the provider could not be asked for, 8 attempts, same
  idempotency key `savers-refund:{refundId}`); the 5-minute payout sweep also sends refunds never sent (> 1 min),
  re-reads refunds still pending at Stripe (> 1 h) and retries transfer reversals (`reversal:{refundId}`).
- A refund after the business was paid reverses the difference from the order's transfer (Stripe transfer reversal,
  metadata `reversalKey`); ledger rows `REFUND`, `COMMISSION_ADJUSTMENT`, `DONATION_ADJUSTMENT`, `REVERSAL`.
  A business-caused refund records a `business_charges` row (`OPEN`; netting from payouts comes with S9b).
- Logs to alert on: `{"alert":"SAVERS_REFUND_FAILED",…}` (error: Stripe failed a refund; the consumer was not refunded
  and needs follow-up), `savers transfer reversal failed` (error).

S8b rollback (run before S8a's; deploy the S8a build first):
```sql
DROP INDEX "consumer_flags_open_key";
DROP INDEX "savers_orders_status_collectionEnd_idx";
DROP INDEX "savers_orders_payoutState_updatedAt_idx";
DROP INDEX "savers_orders_noShowConsumerId_noShowAt_idx";
ALTER TABLE savers_orders DROP COLUMN "noShowConsumerId";
DELETE FROM _prisma_migrations WHERE migration_name = '20261222090000_savers_no_show_payouts';
```
S8b moves money: deploy it only with the Stripe Connect webhook endpoint receiving `payout.paid` and `payout.failed`
(listed above) and the platform able to create transfers. No new environment variables.
- New BullMQ queue `savers-payouts` (prefix `{svforb}`): a `payout.transfer` job per order that is collected or a
  no-show (8 attempts, backoff from 1 min, same idempotency key `payout:{orderId}` every time) and a repeatable
  5-minute sweep (`savers-payout-sweep`) for payouts never enqueued or held. A payout whose organisation's payout
  account cannot receive transfers is held (`payouts.failureCode = ACCOUNT_NOT_READY`, order `payoutState PENDING`)
  and retried when `account.updated` shows it ready again. The last failed attempt pushes `SAVERS_PAYOUT_FAILED`.
- `savers-orders` queue gains a delayed `order.no_show` job per paid order (window end or late time + the market's
  no-show grace, AU 30 min) and a repeatable 5-minute sweep (`savers-order-no-show-sweep`).
- On first deploy the sweeps pick up every order collected under S8a (`payoutState = PENDING`) and pay it, and every
  paid order past its no-show time becomes `NO_SHOW` (and is paid). Check the count first:
  `SELECT count(*) FROM savers_orders WHERE "payoutState" = 'PENDING';`
- Logs to alert on: `savers payout transfer failed` (error), `savers payout held` (warn, a business's payouts are
  paused), `savers bank payout failed`.

S8a rollback (run before S7b's; deploy the S7b build first):
```sql
DROP TABLE consumer_flags, ledger_entries, payouts, food_outcomes;
DROP INDEX "savers_orders_siteId_collectedAt_idx";
ALTER TABLE savers_orders DROP COLUMN "redemptionIdempotencyKey";
DROP TYPE "OutcomePathway", "WeightBasis", "PayoutKind", "PayoutStatus", "ConsumerFlagReason", "ConsumerFlagStatus";
DELETE FROM _prisma_migrations WHERE migration_name = '20261221090000_savers_collections';
```
S8a: no new environment variables or queues. Collected orders get `payoutState = PENDING`; nothing transfers money
until S8b's payout worker is deployed. Code-entry attempts use Redis keys `savers:code-attempts:site:{id}` (10 min)
and `savers:code-lock:site:{id}` (15 min). New routes: `GET /savers/collections`, `GET /savers/collections/preparation`,
`POST /savers/collections/verify-code`, `POST /savers/orders/:orderId/handover`, `POST /savers/orders/:orderId/allow-late`
(business JWT) and `GET /internal/savers/orders/:publicId/status`, `POST …/redeem`, `POST …/acknowledge-receipt`
(HMAC, sv1); all 404 while `SAVERS_ENABLED=false`.

S7 rollback (run before S6's; deploy the S6 build first):
```sql
DROP TABLE collection_authorisations, collection_codes, stock_reservations, order_events, savers_order_lines, savers_orders;
DROP TYPE "SaversOrderStatus", "FulfilmentType", "OrderRefundState", "OrderIssueState", "OrderPayoutState",
  "ReceiptAckState", "GiftState", "RedemptionMethod", "OrderActorType", "StockReservationStatus",
  "CollectionCodeStatus", "CollectionHolderType", "CollectionAuthorisationStatus";
DELETE FROM _prisma_migrations WHERE migration_name = '20261219090000_savers_orders';
```
Any listing with units held by a dropped order keeps them in `savers_listings."quantityReserved"`; before release
there are none. S7a adds `POST /internal/savers/checkout` (HMAC, sv1; 404 while `SAVERS_ENABLED=false`). Stripe:
PaymentIntents use separate charges and transfers (`transfer_group` = order reference, metadata `orderId`,
`reference`); consumer Stripe customers carry only `metadata.consumerRef` (no name or email).

## sv1 Mongo changes (additive) and release steps
The sv1 database is shared with saveful-india-web. Every sv1 Savers change is additive: new `savers_*` collections, new
optional fields, new enum values and new indexes. Nothing existing is renamed, retyped, removed or made required. sv1
runs with Mongoose `autoIndex: true`, so the indexes below are built by the new build on startup; all are on **new,
empty collections**, except `savers_order_line_unique` on the existing `userinventoryitems` (see the V4 row). Build
them **before** the deploy with `scripts/savers/ensure-indexes.ts` (V8; commands under "sv1 release (V8)" below), so
the new build starts with nothing left to build.

| Milestone | Collection / change | Indexes |
|---|---|---|
| V1 | `savers_favourites` (new) | unique `(userId, siteRef)`; `(userId, createdAt -1)`; `(siteRef, userId)` |
| V1 | `savers_locations` (new) | `(userId, createdAt)`; `location` 2dsphere |
| V1 | `savers_preferences` (new) | unique `userId`; `lastKnownLocation.point` 2dsphere (sparse) |
| V3 | `savers_event_receipts` (new; one row per svforb event, payload removed once handled) | unique `eventId`; `(status, receivedAt)`; TTL 180 days on `receivedAt` |
| V3 | `savers_order_states` (new; what sv1 learnt about each order from events) | unique `orderId`; `(purchaserUserId, createdAt -1)` |
| V3 | `savers_deliveries` (new; one row per push/email sent, so nobody is notified twice) | unique `key`; TTL 60 days on `createdAt` |
| V3 | existing email queue: new job types `savers-receipt`, `savers-recall` (additive enum values; the old build never receives them) | none |
| V4 | `savers_savings` (new; one row per collected order for the person who got the food) | unique `(userId, orderId)`; `(userId, collectedAt -1)`; `orderId` |
| V4 | `savers_order_states`: new optional fields `foodRecipientUserId`, `receiptAckRequired`, `receiptAcknowledgedAt`, `kitchenAddedAt` | none |
| V4 | **existing** `userinventoryitems`: new enum value `source: "savers"`; new optional fields `saversOrderId`, `saversLineId`, `saversNote` | `savers_order_line_unique`: unique `(userId, saversOrderId, saversLineId)`, partial `{ saversOrderId: { $exists: true } }`. No existing document has `saversOrderId`, so the index holds no existing document and builds in moments, but it is built on an existing, large collection: autoIndex does it on startup, or run `ensure-indexes.ts` first |
| V7 | `savers_savings`: new optional field `gift` (default false; a gift now also writes a row for the purchaser) | none |
| V7 | `savers_funnel_events` (new; R-RPT-13, user id + type + listing/source only) | `(type, at)`; `(userId, at)`; TTL 400 days on `at` |
| V7 | `savers_funnel_daily` (new; nightly rollup per Melbourne day and market) | unique `(date, market)` |
| V8 | `savers_order_states` (account deletion looks rows up by food recipient) | `foodRecipientUserId` (sparse) |

Release: deploy the new build with `SAVERS_ENABLED=false` → check the existing app (recipes, meal plans, My Kitchen,
perks, notifications, subscriptions) → set the svforb keys → `SAVERS_ENABLED=true`. Rollback: `SAVERS_ENABLED=false`
(the new collections can stay; the old build ignores them).

**Rolling back the build after V4 (not just the flag):** the pre-V4 build cannot save a My Kitchen item with
`source: "savers"` (Mongoose validates the whole document on save), so discarding or consuming such an item would fail
for those users. Prefer the flag. If the build must go back, first run, yourself, against production (dry run, then
apply; idempotent; sets those items to `source: "manual"` and keeps the `savers*` fields):
```bash
cd sv1 && npx dotenv -e .env -- npx ts-node --transpile-only scripts/savers/rollback-inventory-source.ts
cd sv1 && npx dotenv -e .env -- npx ts-node --transpile-only scripts/savers/rollback-inventory-source.ts --apply --production-confirmed
```
saveful-india-web (reads `userinventoryitems`): unaffected; `savers` items count in its totals and appear in its
source breakdown only once it adds the value to its own enum.

**V6 discovery notifications.** No Mongo changes (uses the V1 indexes). New BullMQ queue `savers-discovery` (delayed
lunch/dinner runs) and Redis keys `savers:notif:listing:{listingId}` (set, 48 h) and `savers:notif:{userId}:{day}`
(counter, 48 h). Switch on separately, after Savers itself works: `SAVERS_DISCOVERY_NOTIFICATIONS_ENABLED=true` (read on
every run; set it back to `false` to stop all discovery pushes at once, including runs already queued). Each run logs
one line `savers discovery run` with `listingId`, `slot`, `outcome`, counts and `ms`.

**V7 My Savings, funnel, account deletion.** New BullMQ queues `savers-funnel` (job scheduler `savers-funnel-daily`,
02:15 Australia/Melbourne: rebuilds yesterday and the day before in `savers_funnel_daily`; does nothing while
`SAVERS_ENABLED=false`) and `savers-account` (anonymise retries, job id `savers-anon-{userId}`, 15 attempts from 1 min,
exponential: about three weeks). Redis keys `savers:funnel:{userId}:{type}:{listingId|-}` (5 min, view de-duplication).
**Existing code changed:** `AuthService.deleteAccount` now calls the Savers hook after the sessions are deleted and before
the user is: it removes the user's `savers_preferences/locations/favourites/savings/funnel_events`, deletes their
`savers_deliveries` rows, nulls their id in `savers_order_states`, then calls svforb
`POST /internal/savers/consumers/anonymise`; if svforb fails (or `SAVERS_ENABLED=false`) the retry job does it later and
the deletion carries on. `APP_DEEP_LINK_PATHS` gains `savers` → `/savers` and `savers-orders` → `/savers/orders` (the
receipt email's button now uses `https://backend.saveful.app/api/deeplink/savers-orders`). No backfill: savings rows
written before V7 have no `gift` field and read as `false`.

**sv1 release (V8).** Exact steps, in this order (svforb first: its Savers build and migrations are already live with
`SAVERS_ENABLED=false`):
1. **Indexes (production Mongo, you run it).** Only creates indexes (23: nine new collections plus
   `savers_order_line_unique` on `userinventoryitems`); skips any that already exist; never drops or changes one; prints
   collection and index names only, never the URI. Dry run first, then apply:
   ```bash
   cd sv1 && npx dotenv -e .env -- npx ts-node --transpile-only scripts/savers/ensure-indexes.ts
   cd sv1 && npx dotenv -e .env -- npx ts-node --transpile-only scripts/savers/ensure-indexes.ts --apply --production-confirmed
   ```
   On a copy of production (restored locally) it took 115 ms for `savers_order_line_unique` and changed no data.
   There is **no backfill** for sv1 Savers.
2. **sv1 env** (Railway/host secrets; values never in this file): `SVFORB_INTERNAL_BASE_URL` (svforb public URL incl.
   `/api/v1`), `SVFORB_KEY_ID=SV1_2026A`, `SVFORB_HMAC_SECRET` (= svforb `INTERNAL_HMAC_KEYS` entry `SV1_2026A`),
   `SVFORB_EVENTS_KEY_ID=SVFORB_2026A`, `SVFORB_EVENTS_HMAC_SECRET` (= svforb `SV1_HMAC_SECRET`; svforb `SV1_HMAC_KEY_ID`
   must be `SVFORB_2026A`), `SAVERS_ENABLED=false`, `SAVERS_DISCOVERY_NOTIFICATIONS_ENABLED=false`. Keep the existing
   OTEL endpoints set (unset endpoints fall back to a hard-coded collector address in `src/instrumentation.ts`).
3. **Deploy sv1** (`feature/savers` merged to `main`) and run the read-only smoke check:
   `scripts/savers-smoke-live.sh` (expects Savers routes 404, existing routes 401, health 200, deep links 302).
   Check the existing app by hand (recipes, meal plans, My Kitchen, perks, notifications, subscriptions).
4. **Switch on:** `SAVERS_ENABLED=true`, restart sv1, then `SAVERS_EXPECT=on scripts/savers-smoke-live.sh`
   (Savers routes 401 instead of 404).
5. **svforb events:** set svforb `SV1_EVENTS_URL=https://backend.saveful.app/api/internal/savers/events` (with
   `SV1_HMAC_KEY_ID` / `SV1_HMAC_SECRET` from step 2) and restart svforb. Outbox rows queued until then go out now; watch
   for `SAVERS_EVENTS_AUTH` warnings in sv1 (keys differ) and `DEAD` outbox rows in svforb.
6. **App:** set the redesign rule `savers` (`minAppVersion`, pilot allow list) via the admin app-config, then OTA /
   store release of saveful-app. Later, `SAVERS_DISCOVERY_NOTIFICATIONS_ENABLED=true`.
Rollback: `SAVERS_ENABLED=false` (app-config then stops returning the `savers` rule, so the app hides Savers).
Load (local, k6 `scripts/load/savers-discover.js`, 50 users): discover p95 17.5 ms with cache, zero 5xx.

## Monitoring (alerts)
Outbox `DEAD` rows > 0; sv1 events queue failures; webhook signature failures spike; payout failures; reservation
expiry job lag; svforb breaker open in sv1; reconciliation mismatch (daily job); `SAVERS_REFUND_FAILED` and
`savers transfer reversal failed` logs (S9a); `SAVERS_BUSINESS_CHARGE_FAILED` and open `admin_tasks` (S9b); `RECONCILIATION_MISMATCH`, a
`reconciliation_runs` row `FAILED` or missing for yesterday, and `savers dispute opened` / `lost` logs (S9c);
`Gift sweep:` warnings (an invite expiry or reminder failed; retried next minute) and `order.gift_sweep` job lag (S10a);
5xx on `POST /internal/savers/consumers/anonymise` and `savers anonymise: order not cancelled` warnings (S10b);
`Savers donation outcome failed` / `… sweep failed` errors, `Could not cancel Connect listing … after a failed
donation` errors (an orphan Connect listing to cancel by hand) and `listing.donation_outcome_sweep` job failures (S11a);
`SAVERS_ISSUE_RAISED for … not sent` warnings, `Recall of …: … not removed / not cancelled` warnings (check the order by
hand) and 5xx on `POST /internal/savers/orders/:id/issues` (S11c);
p95 latency of `GET /savers/insights/*` and `GET /savers/payments` above 500 ms, and 5xx on them (S12);
`Savers statement for organisation … failed` errors, `Savers statement … email failed` warnings, statements with
`emailedAt` null older than a day, and 401s on `/internal/analytics/savers/*` (a wrong india-web key) (S13);
`savers collection: stock allocation short` and `savers anonymise: issue photo not deleted` warnings, `Food record hook
sweep failed` errors (S13 follow-up);
`Recurring rule … not generated` / `Recurring occurrence … not closed` errors, `listing.recurring_sweep` job failures or
lag, many occurrences SKIPPED with a `SAVERS_*` reason for one rule, `Savers … email to one user failed` warnings and
`Bulk listing: draft … not removed` errors (S14).
`Product import … stopped` / `Product import sweep failed` errors, `product_import_jobs` rows RUNNING for more than 15
minutes, and p95 of `GET /savers/insights/*/export.csv` / `payments/export.csv` above 5 s (PB1).
`Module billing reconcile failed for org=…` / `Module billing sync skipped` / `Could not release opt-in schedule`
errors, `Module switch-off sweep failed`, `Billing PAYMENT_FAILED … no active admin to tell` warnings, and a growing
`GET /admin/billing/past-due` list (S16).
sv1 (V1–V3): `SAVERS_SVFORB_AUTH` errors (svforb refuses sv1's signature: keys out of step), `SAVERS_EVENTS_AUTH`
warnings (event batches refused: svforb's `SV1_HMAC_*` and sv1's `SVFORB_EVENTS_*` differ, or clock skew > 5 min),
`SAVERS_EVENT_FAILED` errors (an event failed 5 times: `savers_event_receipts` row `FAILED`, see its `error`),
`SAVERS_EVENTS_STUCK` warnings (the recovery sweep re-queued PENDING events: Redis lost jobs) and 503
`SAVERS_UPSTREAM_UNAVAILABLE` rate on `/api/savers/*` (svforb down or sv1's circuit breaker open).
sv1 (V7): `SAVERS_ANONYMISE_FAILED` errors (an account deletion whose svforb anonymisation could not be queued or gave
up after all retries: call `POST /internal/savers/consumers/anonymise` for that consumer by hand), failed jobs in
`savers-account`, `savers funnel rollup failed` errors and a missing `savers_funnel_daily` row for yesterday.
sv1 (V8): `SAVERS_EVENTS_FAILED_JOBS` errors (event jobs that failed and stayed failed for over 10 minutes; checked every
5 minutes), `SAVERS_SVFORB_BREAKER_OPEN` errors (sv1 stopped calling svforb for 15 s after 5 failures in 30 s) and
`SAVERS_EVENT_LAG` warnings (an event handled more than 2 minutes after svforb's `occurredAt`; `lagMs` in the line).
All sv1 alerts are JSON log lines with an `alert` field; sv1 ships its logs through OpenTelemetry (its console shows
nothing after startup), so set the alert rules on the OTEL log backend.
