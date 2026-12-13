<!-- Synced copy of ~/Documents/saveful/savers-milestones/DEPLOYMENT.md. Edit the master, then run scripts/sync-docs.sh. -->

# Saveful Savers — deployment & configuration

Each repo's last milestone (S15, V8, BA10, A10, PF6, W4) completes its section here: migration names, exact
dashboard steps, rollback. Values are **never** written in this file: only names and where they are set.

## Rollout order
0. Per repo: QA milestone ✅ → pull request `feature/savers` → `main` (merge `main` in first, gate green) → deploy.
1. svforb: migrations (additive) → deploy with `SAVERS_ENABLED=false` → Stripe webhooks + Connect configured → flag on
   for staging, then production.
2. sv1: indexes created (savers collections) → deploy with `SAVERS_ENABLED=false` → keys exchanged with svforb → flag on.
3. Saveful-enterPrise + Saveful-Business: deploy with Savers flags off → turn on for pilot orgs.
4. saveful-app: store build with native modules (A0) → sv1 redesign rule `savers` with `minAppVersion`, allow list for the
   pilot → percent rollout.
5. saveful-india-web: deploy W-milestones → `SAVERS_ANALYTICS_ENABLED=true`.
Rollback: flip the flags off (no data loss); payments in flight continue to be processed by webhooks.

## Shared secrets (pairs must match)
| Pair | svforb | Other side |
|---|---|---|
| sv1 → svforb requests | `INTERNAL_HMAC_KEYS` (JSON `{ "SV1_2026A": { "client": "SV1", "secret": "<secret>" }, "INDIA_WEB_2026A": { "client": "INDIA_WEB", "secret": "<secret>" } }`; rotation adds a second key id per client) | sv1 `SVFORB_KEY_ID=SV1_2026A`, `SVFORB_HMAC_SECRET` |
| india-web → svforb | same JSON, key id `INDIA_WEB_2026A` | india-web `SVFORB_ANALYTICS_KEY_ID=INDIA_WEB_2026A`, `SVFORB_ANALYTICS_HMAC_SECRET` |
| svforb → sv1 events | `SV1_EVENTS_URL`, `SV1_HMAC_KEY_ID`, `SV1_HMAC_SECRET` | sv1 `SVFORB_EVENTS_KEY_ID`, `SVFORB_EVENTS_HMAC_SECRET` |

## Environment variables by repo
**svforb:** `SAVERS_ENABLED`, `PAYMENTS_PROVIDER` (`stripe`|`fake`), `STRIPE_PAYMENTS_WEBHOOK_SECRET`,
`STRIPE_CONNECT_WEBHOOK_SECRET`, `INTERNAL_HMAC_KEYS`, `SV1_EVENTS_URL`, `SV1_HMAC_KEY_ID`, `SV1_HMAC_SECRET`,
`SAVERS_CODE_ENC_KEY`, `SAVERS_CODE_HMAC_PEPPER`, `PLATFORM_ADMIN_BOOTSTRAP_SECRET`, `PORTAL_ORIGIN`,
`SAVERS_PUBLIC_API_URL` (S4: public base URL incl. `/api/v1`, e.g. `https://s4b.saveful.app/api/v1`; Stripe Account
Link return/refresh URLs are built from it; payout-link returns 503 without it)
(existing Stripe secret key, DB, Redis, Firebase vars unchanged). Dev only: `SAVERS_MASTER_DIR` (path to the master
milestone folder, used by `savers:contract:write`; never set in deployed environments).
**sv1:** `SAVERS_ENABLED`, `SVFORB_INTERNAL_BASE_URL`, `SVFORB_KEY_ID`, `SVFORB_HMAC_SECRET`, `SVFORB_EVENTS_KEY_ID`,
`SVFORB_EVENTS_HMAC_SECRET`, `SAVERS_DISCOVERY_NOTIFICATIONS_ENABLED`.
**Saveful-Business:** `EXPO_PUBLIC_API_BASE_URL` (non-prod only), `EXPO_PUBLIC_SAVERS_ENABLED` (dev only),
`EXPO_PUBLIC_PORTAL_ORIGIN` (backup-card link to the portal); launch via
`SAVERS_LAUNCHED` + OTA update.
**saveful-app:** `EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY`; Apple merchant id in
`app.config.ts`.
**Saveful-enterPrise:** `NEXT_PUBLIC_SAVERS_ENABLED`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (backup card, PF2).
**saveful-india-web:** `SVFORB_INTERNAL_BASE_URL`, `SVFORB_ANALYTICS_KEY_ID`, `SVFORB_ANALYTICS_HMAC_SECRET`,
`SAVERS_ANALYTICS_ENABLED`.

## Stripe dashboard (test first, then live)
- Connect enabled (Express, AU), branding, platform terms; payout schedule set per account by API (daily).
- Webhook endpoints: `https://s4b.saveful.app/api/v1/payments/webhook/stripe` (platform events:
  `setup_intent.succeeded` (S4, backup card), `payment_intent.*`, `charge.refunded`, `charge.dispute.*`) and `/payments/webhook/stripe-connect` (Connect events:
  `account.updated`, `payout.paid`, `payout.failed`, `transfer.reversed`).
- Apple Pay: merchant id + certificate; Google Pay enabled.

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

| Milestone | Migration | Rollback |
|---|---|---|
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

S5 rollback (run before S4's; deploy the S4 build first):
```sql
DROP TABLE listing_events, listing_declarations, savers_listings, outbox_events;
DROP TYPE "SaversListingStatus", "FoodDateType", "PauseReason", "ListingDeclarationKind", "OutboxStatus";
DELETE FROM _prisma_migrations WHERE migration_name = '20261217090000_savers_listings';
```
S5 adds the BullMQ queue `savers-listings` (prefix `{svforb}`): delayed go-live / end / expiring-notice jobs and a
repeatable 5-minute sweep (`savers-listing-sweep`). No new environment variables. Outbox rows accumulate as
`PENDING` until S6's dispatcher is deployed.

## Monitoring (alerts)
Outbox `DEAD` rows > 0; sv1 events queue failures; webhook signature failures spike; payout failures; reservation
expiry job lag; svforb breaker open in sv1; reconciliation mismatch (daily job).
