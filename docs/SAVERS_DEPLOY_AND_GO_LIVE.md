# Saveful for Business (svforb): deploy Savers, test mode → live

This guide is for whoever deploys svforb. It covers:
- the Stripe webhooks to set up
- the environment variables to set
- the deploy steps
- how the migration was checked
- how to move from Stripe test mode to live

The full reference is `docs/savers/DEPLOYMENT.md`.

## 1. Stripe webhooks

Set all three up in **test mode** first, then repeat them in live mode (section 6).

Settings for every endpoint:
- **Where:** Stripe dashboard → Developers → Webhooks → **Add destination**.
- **Payload style:** **Snapshot**. Thin payloads will not work.
- **API version:** `2026-06-24.dahlia`, the version svforb's Stripe library is pinned to. If it isn't offered, the newest one listed (for example `2026-02-25.clover`) also works.
- **Destination type:** Webhook endpoint.

**Each endpoint has its own signing secret.** You cannot reuse one secret for another endpoint.

| # | Endpoint | Scope | URL | Secret (env) |
|---|---|---|---|---|
| 1 | Billing (already exists) | Your account | `https://s4b.saveful.app/api/v1/billing/webhook/stripe` | `STRIPE_WEBHOOK_SECRET` |
| 2 | Savers payments | Your account | `https://s4b.saveful.app/api/v1/payments/webhook/stripe` | `STRIPE_PAYMENTS_WEBHOOK_SECRET` |
| 3 | Savers Connect | **Connected accounts** | `https://s4b.saveful.app/api/v1/payments/webhook/stripe-connect` | `STRIPE_CONNECT_WEBHOOK_SECRET` |

Events to tick for each endpoint. These are the only events the code handles; any others are ignored.

1. **Billing:**
   - `checkout.session.completed`
   - `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`
   - `invoice.paid`, `invoice.payment_succeeded`, `invoice.payment_failed`
   - `subscription_schedule.released`, `subscription_schedule.completed`, `subscription_schedule.canceled`
2. **Savers payments:**
   - `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`
   - `setup_intent.succeeded`
   - `refund.updated`, `refund.failed`
   - `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`
   - `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated`
3. **Savers Connect:**
   - `account.updated`
   - `payout.paid`, `payout.failed`

**Before you create endpoint 3, turn on Connect.** Go to Stripe → Connect → Get started, then:
- choose **Express** accounts, country **Australia**
- fill in the platform profile and branding

svforb creates classic (v1) Express accounts, so their events only reach a **Connected accounts** endpoint.

**After creating an endpoint:** open it, click **Signing secret** → **Reveal**, copy the `whsec_…` value into `.env`, and restart the server.

## 2. Environment variables (svforb)

Existing values stay as they are. Values below marked "random" are generated as shown; never reuse them between staging and production.

| Variable | Test mode (now) | Live | Notes |
|---|---|---|---|
| `STRIPE_SECRET_KEY` | `sk_test_…` | `sk_live_…` | Must be the same mode as the three webhook secrets |
| `STRIPE_WEBHOOK_SECRET` | test endpoint 1 | live endpoint 1 | Existing billing webhook |
| `STRIPE_PAYMENTS_WEBHOOK_SECRET` | test endpoint 2 | live endpoint 2 | |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | test endpoint 3 | live endpoint 3 | |
| `SAVERS_ENABLED` | see section 4 | `true` at launch | `false` hides every Savers route (404) |
| `PAYMENTS_PROVIDER` | `stripe` | `stripe` | `fake` is for tests only |
| `SAVERS_PUBLIC_API_URL` | `https://s4b.saveful.app/api/v1` | same | |
| `PORTAL_ORIGIN` | `https://enterprise.saveful.app` | same | No trailing slash |
| `SAVERS_CODE_ENC_KEY` | random, `openssl rand -base64 32` | keep the same | **Never change once orders exist.** Back it up. |
| `SAVERS_CODE_HMAC_PEPPER` | random, `openssl rand -base64 48` | keep the same | **Never change once orders exist.** Back it up. |
| `PLATFORM_ADMIN_BOOTSTRAP_SECRET` | random | remove after use | Used once to create the first platform admin |
| `INTERNAL_HMAC_KEYS` | JSON with `SV1_2026A` and `INDIA_WEB_2026A` | same | Give each secret to sv1 and india-web |
| `SV1_HMAC_KEY_ID`, `SV1_HMAC_SECRET` | `SVFORB_2026A` and a random secret | same | Give both to sv1 |
| `SV1_EVENTS_URL` | unset until sv1 V3 is live | `https://backend.saveful.app/api/internal/savers/events` | While unset, events wait as PENDING; none are lost |

The Stripe **publishable** key (`pk_test_…` / `pk_live_…`) is not used by svforb. It goes into the apps:
- saveful-app: `EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY`
- Saveful-enterPrise: `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`

It must be from the same Stripe account and mode as `STRIPE_SECRET_KEY`.

## 3. Deploy steps

1. **Back up the production database.** It is cheap insurance, even though the migrations are additive.
2. **Merge `feature/savers` into `main`.** There are no conflicts and `main` has nothing that the branch lacks.
3. **Run `npx prisma migrate deploy` against production**, before swapping the build. This applies 24 additive migrations, from `20261213120000_savers_markets_fees_verification` to `20270102100000_s16_module_billing`. The build that is running now keeps working on the migrated schema (proven below).
4. **Deploy the new build** with the env from section 2.
5. **Upload the standard listing images** to S3 under `savers/standard-images/` (file names are in `docs/savers/DEPLOYMENT.md`).
6. **Run the smoke check.** It is read-only and safe on production:
   - `scripts/savers-smoke-live.sh` when `SAVERS_ENABLED=false`
   - `SAVERS_EXPECT=on scripts/savers-smoke-live.sh` when it is `true`
7. **Check the webhooks.** In the Stripe dashboard, send a test event to each endpoint. Each should return 200.

### What changes for existing customers on deploy
- **Failed-payment notices start for every plan customer.** When a subscription payment fails, the org's admins get an email and a push: "Your Saveful payment didn't go through…". When the payment later succeeds, they get "Payment received, thanks".
- **Five unused, unauthenticated routes now return 404:** `/proximity/*` (including `fix-locations`) and `/search/driver/*`. This is a security fix from S0. No app in the workspace calls them.
- **Nothing else changes.** Every org stays on plan billing until it opts in.

### Rollback
- Redeploy the previous build. The schema can stay, because it is additive.
- Rollback SQL is in `docs/savers/DEPLOYMENT.md`, but it is not needed for a build rollback.

## 4. Testing in production with Stripe test mode

While `STRIPE_SECRET_KEY` is `sk_test_…`, no real money moves.

The migration creates the AU market as **LIVE**. With `SAVERS_ENABLED=true`, any AU business could set up Savers through the API, but nobody can buy yet:
- there is no Business app UI yet
- consumers reach Savers only through sv1, which is not built yet

Options, from safest:

1. **Staging (recommended).** A second server and a separate database, made from a copy of production; section 5 shows the copy works. Use `SAVERS_ENABLED=true` and Stripe test mode there. Frontend developers point at staging. Production stays `false`.
2. **Production with `SAVERS_ENABLED=true` in test mode.** Frontend developers use their own test orgs. Before going live, clean up the test-mode data (section 6, step 5).

## 5. How the migration was checked (2026-12-14)

1. **Copied production locally.** Production (Postgres 18.7, PostGIS 3.6, 25 MB, 49 migrations) was dumped read-only into a local Docker container. The copy matched exactly: 66 tables and 14,541 rows, with every table's row count equal.
2. **Migrated the copy.** `prisma migrate deploy` applied the 24 migrations in under 1 s, and `prisma migrate diff` showed the schema matches the code exactly.
3. **Checked that no existing data changed.** Every existing table was fingerprinted before and after, using an md5 hash of every row over its original columns. Every table was identical. The only differences were `_prisma_migrations`, which gained the 24 rows recording the migrations, and the PostGIS catalogue view `geography_columns`. All 91 orgs are `billingModel = PLAN`.
4. **Compared the old and new builds.** The current production build and the new build each ran against the migrated copy. Each called every existing parameter-free GET endpoint (50) as 11 real users (business, charity and farmer org admins, enterprise super admin and admin, site admin, site user, org member, platform admin), for 550 calls per build.
   - 495 calls returned identical data, or the same data plus new fields.
   - The other 55 calls are the 5 routes removed in S0 (5 routes × 11 users).
   - The current production build still runs on the migrated database, so migrating first is safe.
5. **Found an existing bug, unrelated to Savers.** `GET /food-listings/site` and `GET /food-listings/recent` return 500 for users with no site in their token, on the current build as well. Behaviour is unchanged.

## 6. Going live (Stripe live mode)

1. **Activate Connect in live mode.** Stripe reviews the platform profile.
2. **Create the three endpoints again in live mode.** Use the same URLs and events as section 1.
3. **Swap the Stripe values together**, then redeploy:
   - `STRIPE_SECRET_KEY` becomes `sk_live_…`
   - the three live `whsec_…` secrets
   - the apps' publishable keys become `pk_live_…`
4. **Set up Apple Pay and Google Pay for live:** the merchant id, certificate and domain verification.
5. **Clean up test-mode data.** Anything created in test mode does not exist in live mode:
   - Stripe customer and subscription ids on orgs
   - Savers payout accounts (businesses onboard again)
   - `module_billing_products`
   - test orders and listings

   Write and review that clean-up SQL before going live, and run it against a copy first.
6. **Make one real small payment and refund** to confirm everything works.
