<!-- Synced copy of ~/Documents/saveful/savers-milestones/milestones/1-svforb.md. Edit the master, then run scripts/sync-docs.sh. -->

# svforb (S4B backend) — Saveful Savers milestones

**Owner:** backend (Basir). **Repo:** `svforb` (NestJS 11, Prisma 7 + pg adapter, PostgreSQL + PostGIS,
BullMQ/Redis, Stripe, Firebase push). **Builds first** — every other repo depends on it.

Read before any milestone: `docs/savers/SPEC.md`, `ARCHITECTURE.md`, `CONTRACT.md`, `TESTING.md`, and
`docs/savers/BASE_PROMPT.md` (the rules every AI session follows). Existing feature docs worth mirroring:
`docs/consolidated-collections/BACKEND_GUIDE.md` ("stack facts"), `docs/preferred-charities/*`.

## Build order and status

| # | Milestone | Brief | Unblocks | Status |
|---|---|---|---|---|
| S0 | Safety, local Docker env, test harness, flag | §27 | everything | ✅ 2026-12-13 `373b6c7`: gate green, handoff `api/S0.md` |
| S1 | Markets, settings, fee engine, verification record (foundations #2, #5) | §21, §26, §35 | S3–S13 | ✅ 2026-12-13 `c5448f2`: gate green, handoff `api/S1.md` |
| S2 | Module registry & switches, monthly fee preview (foundation #1) | §4.2, §21.2, §35 | D06/D07, S4 | ✅ 2026-12-13 `940f959`: gate green, handoff `api/S2.md` |
| S3 | Product & stock record, My Products, taxonomy (foundation #3) | §8, §35 | app B04–B05 | ✅ 2026-12-13 `3a7fb51`: gate green, handoff `api/S3.md` |
| S4 | Payment provider abstraction, Stripe Connect, activation B00, business saved method (#7) | §4.4, §22, §35 | S5, app B00 | ✅ 2026-12-13 `1a5b95f`: gate green, handoff `api/S4.md` |
| S5 | Listings: create, validate, publish, lifecycle, manage (B05–B10) | §7, §9 | app B03–B10 | ✅ 2026-12-13 `90fb210`: gate green, handoff `api/S5.md` |
| S6 | Internal API (HMAC), consumers, discovery, outbox → sv1 | §15, §27 | sv1 V1 | ✅ 2026-12-13 `d0827d1`: gate green, handoff `api/S6.md` |
| S7 | Checkout, reservations, payments, order paid (foundation #4) | §17, §22 | sv1 V2, app B11 | ✅ 2026-12-13 `827ca98` (S7a), `6f7aa1c` (S7b): gate green, handoff `api/S7.md` |
| S8 | Collections, codes, redemption, no-shows, payouts, realtime | §10, §21, §22 | app B11–B15 | ✅ 2026-12-13 `b2ba5d0` (S8a), `3e7f739` (S8b), `1a87a33` (S8c): gate green, handoff `api/S8.md` |
| S9 | Cancellations, refunds, store closure, business charges, ledger, disputes | §22, §23 | app B10.1, B22 | ✅ 2026-12-14 `31a87d3` (S9a), `88fd3bc` (S9b), `de8f891` (S9c): gate green, handoff `api/S9.md` |
| S10 | Gifts, nominees, ratings, consumer order views, anonymise | §17.1, §19, §16 | sv1 V3 | ✅ 2026-12-14 `16ded78` (S10a), `63d70b4` (S10b): gate green, handoff `api/S10.md` |
| S11 | Remaining food, Connect handoff, outcomes ledger (#6), MFC, issues, recalls | §11, §12, §23 | app B16, B23, B24 | ✅ 2026-12-14 `4e81cad` (S11a), `9b68e5a` (S11b), `b697059` (S11c): gate green, handoff `api/S11.md` |
| S12 | Insights, payments reporting, CSV (B17–B23; D-only parts in PB1) | §13, §22 | app B17–B23, portal D01–D03 | ✅ 2026-12-14 `1f30805` (S12a+b+c together): gate green, E16 exact, p95 ≤ 310 ms on 200k orders, handoff `api/S12.md` |
| S13 | Admin services (endpoints in PB2), statements, analytics API for D04 | §21.2, §24, §25 | portal admin, india-web | ✅ 2026-12-14 `ae7366d` (tasks 5–6; tasks 1–4 are built and accepted in PB2): gate green, statements = B22 per month/currency in org tz, analytics = insights, handoff `api/S13.md` |
| S14 | Listing efficiency: recurring, bulk, CSV import, image library, defaults, notification prefs | §8.2, §8.3, §10 | app/portal extras | ✅ 2026-12-14 `9d27457` (S14a+b+c): gate green, generation 24 h ahead in site tz (DST-tested), bulk ≤ 50 per-row errors, prefs PUSH/EMAIL/BOTH/OFF, handoff `api/S14.md` |
| S15 | Hardening: full e2e E1–E20, contract check, load test, OpenAPI, QA, deployment | §29, §32 | release | ✅ 2026-12-14 `1750a28` (QA staging walk + deploy review pending Basir) |
| S16 | Module billing: charge per site/module + one monthly tax invoice (brief §21.2) | R-MOD-05..07 | D06/D07 | ✅ 2026-12-14 `6359dfe`: gate green, opt-in only (PLAN orgs untouched), D06 = one $882 invoice with 8 coded lines (fake Stripe), mid-month on = prorated now / off = until the 1st, failed payment notified once per attempt, handoff `api/S16.md` |
| PB3 | Portal endpoints: modules & enterprise prices — build right after S2 | §21.2, §24 | portal PF3, PF5 | ✅ 2026-12-13 `298b1a6`: gate green, handoff `api/PB3.md` (E19 completes in S5) |
| PB1 | Portal endpoints: D-tab data, exports, product CSV import — after S12 + S14c | §13 | portal PF1, PF2 import | ✅ 2026-12-14 `4c0180d`: gate green, D-tab totals = B17 (E16), CSV = JSON, import 3 ok / 2 errors, handoff `api/PB1.md` |
| PB2 | Portal endpoints: admin Savers APIs + market settings — after S13 | §24 | portal PF4 | ✅ 2026-12-14 `d6d9548`: gate green, every admin write reason-required + audited, market versions from tomorrow, handoff `api/PB2.md` |

**All svforb backend is Basir's**, including the portal-only endpoints PB1–PB3 (bottom of this file). Suggested
sequence: S0 → S1 → S2 → **PB3** → S3 … S12 → S14 → **PB1** → S13 → **PB2** → S15 → S16.
**Every backend milestone ends with an API handoff** (`API_HANDOFF.md`): Swagger updated, `api/<id>.md` written,
fixtures regenerated. The frontend teams build screens and connect them using that handoff; they never write backend.

Tick ☐ → ✅ with a one-line note when accepted. After **S8 + S11 + S12** the Saveful-Business app can build
every Savers screen against real APIs (consumer orders come from `npm run savers:dev-fixtures` until sv1 is done).

---

## S0 — Safety, local Docker env, test harness, flag
**Why first:** exploration found security holes and no local DB that can run the PostGIS migrations.

Tasks
1. **Security fixes** (SPEC R-SEC-05):
   - `POST /auth/register/platform-admin`: require `PlatformAdminGuard` **or** a one-time bootstrap secret header
     (`PLATFORM_ADMIN_BOOTSTRAP_SECRET`, timing-safe compare, disabled when unset). Saveful-enterPrise calls this
     route from its admin UI — keep it working for logged-in platform admins.
   - `src/gateway/listing.gateway.ts`: verify JWT in `handleConnection`, restrict CORS to known origins, remove the
     hard-coded `greet` reply (line ~52), and require auth for `driver:location`/`driver:accept` messages.
   - List every unauthenticated route (`/proximity/*`, `/geo/nearby-charities`, `/search/driver/*`,
     `PATCH /organization/ccordinates/:id`) in the report with a recommendation; **ask before changing** any route
     the mobile apps call without a token.
0. **Baseline first:** `npm ci`, then run `npx tsc --noEmit`, `npm run lint` (it runs `eslint --fix`, so revert its
   unrelated diff) and `npm test`. Record the results in the report **before** changing anything, so later failures
   are attributable.
2. **Docker**: replace `postgres:17` with `postgis/postgis:17-3.5`; add `postgres-test` (port 5433, tmpfs),
   optional `stripe-cli` profile (TESTING §3). The existing `redis` service keeps `6379`; svforb tests use Redis DB
   **5** and sv1 tests use a different port/DB (V0), so both stacks can run at once.
3. **Test harness**: dev deps `dotenv-cli`, `nock`, `supertest` (check before adding). `.env.test` (no secrets),
   `scripts/assert-test-db.ts` guard (host must be `localhost`/`127.0.0.1`, port 5433, db name ending `_test`).
   npm scripts:
   - `test:db:reset` = guard + `dotenv -e .env.test -- prisma migrate reset --force` (Prisma 7 no longer seeds on
     reset; run `npx prisma migrate reset --help` first and drop any flag it doesn't list).
   - `test:savers:int` = `jest -c test/jest-int.json --runInBand`, where `test/jest-int.json` has `rootDir: ".."`,
     `testRegex: ".*\\.int-spec\\.ts$"`, `moduleNameMapper` copied from package.json `jest`, `setupFiles:
     ["<rootDir>/test/setup-env.ts"]` (loads `.env.test`), `testTimeout: 30000`.
   - `test:savers:e2e` = same with `test/jest-e2e-savers.json` and `testRegex: "test/savers/.*\\.e2e-spec\\.ts$"`
     (boots the Nest app with `FakePaymentProvider`).
   - `savers:dev-fixtures` (local DB only, guard enforced).
   A `test/utils/db.ts` with `truncateSavers()` and factories. The default `npm test` keeps scanning `src/**/*.spec.ts` only.
4. **Feature flag** `SAVERS_ENABLED` (env, default false): `SaversEnabledGuard` returning 404 when off (pattern:
   `ConsolidatedEnabledGuard`).
5. **http-cache**: add `/savers`, `/admin/savers`, `/internal` prefixes to `src/infra/http-cache/http-cache.domains.ts`
   — `/savers` reads in a new `savers` domain, `/internal` and all money/stock routes `@NoCache()`.
6. Copy `savers-milestones/*` docs into `docs/savers/` (done by the sync script; verify present).

Accept when
- Unauthenticated `POST /auth/register/platform-admin` → 401/403; the admin UI path still works with a platform admin JWT.
- Socket connection without a valid JWT is rejected (test).
- `docker compose up -d postgres-test redis && npm run test:db:reset` applies **all existing migrations** (PostGIS
  included) on the local test DB; the guard refuses a non-local URL (test).
- `npm run lint && npm run build && npm test` green; one sample `*.int-spec.ts` runs against the test DB.

---

## S1 — Markets, settings, fee engine, verification record
Foundations #2 and #5. SPEC §3, §11 (R-FEE-01), R-ACT-03.

Tasks
1. Prisma: `Market`, `MarketSettingVersion`, `FeeSchedule`, `OrgFeeOverride`, `OrganisationVerification`, enums
   (`MarketStatus`, `FeeType`, `FeeBasis`, `FeeCalc`), `AuditArea += SAVERS, MODULES, COMMERCIAL_SETTINGS`.
   Also add nullable `Organisation.timezone` and `Site.marketCode` (FK to `Market.code`). Backfill: `Site.marketCode`
   = `AU` where `Organisation.region = AU`, otherwise null. `Organisation.timezone` = the timezone of the org's oldest
   site that has one, else the market default (`Australia/Melbourne` for AU). One additive migration, hand-reviewed SQL.
   `Region` has no NZ/UK and stays unchanged; NZ/UK sites get `marketCode` from platform admin later.
2. Seed (idempotent, `prisma/seed-savers.ts`, called from seed): AU LIVE with SPEC §3 values; NZ DRAFT; UK NOT_SET_UP;
   Savers COMMISSION `FLAT_BPS 2000` for AU; Sell More schedules seeded **inactive** (`effectiveFrom` null) for later.
3. `MarketSettingsService.resolve(marketCode, at = now)` (R-MKT-03), `marketForSite(siteId)` (R-MKT-01: `Site.marketCode`; null → `SAVERS_MARKET_NOT_LIVE`),
   `orgTimezone(orgId)` (`Organisation.timezone`, else first site timezone, else market default), cached in Redis 60 s, busted on write.
4. Pure `fees/compute-fee.ts`: `computeFee({calc, rateBps, amountMinor, tiers}, baseMinor)` with tiered marginal
   brackets; `resolveCommissionBps(orgId, module, market, at)` applying `OrgFeeOverride`.
5. Pure `money/allocation.ts`: `allocate({grossMinor, feeMinor, commissionBps, donationEnabled, donationShareBps})`
   and `estimateBusinessShare(saverPriceMinor, settings, commissionBps)` exactly as SPEC §5.3, §8.5 (roundHalfUp
   on integers, no floats).
6. `VerificationService`: get/upsert `OrganisationVerification`; ABN format + checksum validation (11 digits, AU
   weighting) as `abnStatus` VALID/INVALID (live ABR lookup is a later option — leave interface `AbnLookupProvider`).

Accept when
- Table-driven specs: allocation (brief $10 example → 760/190/19/171; odd cents; 0 fee; 100% refund), estimate (B06A
  $6 → "about $4.56" with AU defaults), tiered brackets ($8,000 with 10/7.5/5 tiers → $725), resolver picks the right
  effective version (past/future/equal timestamps), override beats market.
- ABN checksum spec (valid/invalid samples). Seed re-run creates no duplicates.

---

## S2 — Module registry & switches, monthly fee preview
Foundation #1. SPEC §11 R-MOD-01..05. Backs D06 (admin) and D07 (enterprise admin).

Tasks
1. Prisma: `ProductModuleDef`, `OrgModule`, `SiteModule`, `ModulePrice` (`organisationId`, `siteId?`, `priceKey`,
   `amountMinor`, `effectiveFrom`, `reason`, `createdBy`; append-only); enums `ModuleKey`, `ModuleScope`,
   `ModulePriceKey { MFC, CONNECT, MFC_CONNECT, SELL_MORE }`; `SellMoreAgreement` (`organisationId`,
   `monthlyFeeMinor`, `creditAgainstCommission`, `commissionBps`, `onboardingFeeMinor`, `effectiveFrom`, `reason`;
   append-only; stored only, D06 shows it, nothing is charged yet).
   Seed defs: MFC(SITE), CONNECT(SITE), SAVERS(SITE), SELL_MORE(ORG).
2. `ModuleAccessService.isEffective(siteId, module)`: org switch ∧ site not off ∧ (for MFC/CONNECT) existing plan
   entitlement (`subscriptions` module, `expandModules`) — **do not change existing plan gating**; SAVERS has no plan
   dependency (free, commission only). Backfill migration: create `OrgModule` rows ON for MFC/CONNECT where the
   current plan entitles them, so behaviour is unchanged.
3. Extend `ProductModule` type, `ALL_MODULES`, `MODULE_DISPLAY_NAME` (in `subscription.constants.ts`), the private
   `MODULE_LABEL` in `module-request.service.ts:13`, and the `MODULE_REQUIRED` error to include `SAVERS` (and
   `SELL_MORE` defined but unused). Today's `@RequiresModule` (`requires-module.decorator.ts:12`) is org/plan level.
   Add a separate `@RequiresSiteModule('SAVERS')` guard that resolves the site in this order: route param `siteId`,
   then query `siteId`, then body `siteId`, then the site of the route's `:id` listing/order/collection. If none is
   found → 400. It checks `ModuleAccessService.isEffective`; off → 403 `SAVERS_MODULE_OFF`.
   Add the Sell More seller/buyer roles to the permission model now, unused (R-PERM-06).
4. Monthly fee calculator, pure `previewMonthlyFee(input, asOf)` in `modules/fee-preview.ts` (the portal's PB3 calls it): per site, MFC+CONNECT on → combined price, else sum; single-site Connect free;
   SAVERS 0; SELL_MORE org-level; uses `ModulePrice` org rows else scope defaults (single $49 MFC; multi $69/$69/$99;
   enterprise per org) — R-MOD-05; effective from first day of next month in org timezone.
5. HTTP layer: `GET/PUT /savers/modules`, admin `…/modules`, `…/prices`, `…/monthly-fee-preview` is built in
   **PB3** (bottom of this file, right after S2). Here: expose `ModuleSwitchService.apply(orgId,
   changes, actor, reason?)` (transaction + `AuditLog(area MODULES)` + task 6 hook) for PB3 to call, with specs.
6. Switching SAVERS off for a site → its LIVE/SCHEDULED listings → PAUSED (`MODULE_OFF`) (R-MOD-04) — implement the
   hook now, exercised fully in S5.

Accept when
- Specs reproduce the deck examples: single café $49; 8-site group $732 (and $792 → $732 after switching Connect off
  at 2 sites); enterprise 20 sites $79/$129 → $2,330.
- Existing MFC/CONNECT gating regression spec: an org on CONNECT_SINGLE behaves exactly as before.
- `ModuleSwitchService.apply` spec: audit row written with who/when/before/after; another org's site → not found.

---

## S3 — Product & stock record, My Products, taxonomy
Foundation #3. SPEC §5.1, §5.4, R-PRD-01..04. Screens B04A, B04B, B04C, B05A, B05C, B05C.1.

Tasks
1. Prisma: `Product`, `StockBalance`, `StockAllocation`, `StockMovement`, enums `ProductKind`, `ProductScope`,
   `FoodType`, `StorageKind`, `Pathway`.
2. `savers/taxonomy.constants.ts` (categories, food types, storage kinds, allergens per market from
   `MarketSettingVersion.allergenLabels`, dietary tags) + `GET /savers/taxonomy` (CONTRACT B.2) with standard images
   (S3 keys in config; fallback none).
3. `ProductsService` + controller: list (kind, siteId, q, pagination, ORG + SITE scope visible to the site), get with
   `stock` summary (R-PRD-03), create/update/archive with R-PERM-03, photo upload via existing S3 presign.
4. `StockService` (used later by listings, Connect, Sell More): `allocate(productId, siteId, pathway, units, source)`,
   `release`, `consume`; summary per pathway. Stock tracking is **optional** for Savers-only businesses: when no
   `StockBalance` exists, B04C shows listed counts only.

Accept when
- Specs: scope visibility (ORG product visible at every site of org; SITE product only at its site), STAFF can't create
  ORG products, archived hidden, search, B04C summary maths (36 pots: 6 Savers, 24 Sell More, 0 Connect, 6 not listed).
- DTO names prefixed `Savers…` (Swagger duplicate-name rule).

---

## S4 — Payments abstraction, Stripe Connect, activation (B00), business saved method
SPEC §4, ARCHITECTURE §5, R-ACT-01..05, R-FEE-02.

Tasks
1. `src/modules/payments/payment-provider.interface.ts` (+ `FakePaymentProvider` for tests,
   `StripeConnectProvider`). Provider chosen by `PAYMENTS_PROVIDER` (`stripe` | `fake`).
2. Prisma: `SaversActivation`, `PayoutAccount`, `PaymentRecord`, `StripeWebhookEvent` reuse: add
   `source` enum column `BILLING|PLATFORM|CONNECT` with default `BILLING`, so existing rows stay valid and the event id
   unique key becomes `(source, eventId)`. Also add nullable `saversSuspendedAt`, `saversSuspendedReason` on
   `SaversActivation` (used by portal PB2 suspend).
3. Stripe Connect Express: create account (country from market, `business_type` from the org's verification record: `company`, or `individual` for sole traders; capabilities `transfers`),
   account link (`returnUrl`/`refreshUrl` validated against an allowlist: business app deep link + portal origin),
   Stripe requires **https** return/refresh URLs, so add a public redirect route
   `GET /savers/activation/stripe-return?target=APP|PORTAL&result=RETURN|REFRESH` (no auth, no data, rate-limited):
   `APP` → 302 `savefulbusiness://savers/activation?result=…`; `PORTAL` → 302 `${PORTAL_ORIGIN}/business/savers/activation?result=…`
   (`PORTAL_ORIGIN` env). Clients send `target` only; svforb builds the real Stripe URLs itself.
   `account.updated` handling (R-ACT-04: losing payouts → notify `SAVERS_VERIFICATION_CHANGED`, block new listings).
   Set connected account payout schedule `daily`.
4. Webhook controllers: `POST /payments/webhook/stripe` (platform; secret `STRIPE_PAYMENTS_WEBHOOK_SECRET`) and
   `POST /payments/webhook/stripe-connect` (`STRIPE_CONNECT_WEBHOOK_SECRET`); raw body, signature check, dedupe,
   async processing through a BullMQ `payments` queue (ack fast). Existing `/billing/webhook/stripe` untouched.
5. Activation endpoints (CONTRACT B.1) and service: checklist derivation, food registration per state (setting
   `stateRequiresFoodRegistration`, default all AU states true), insurance confirm, site participation (each site
   needs geolocation, timezone, collection instructions), terms acceptance record (R-ACT-02), commission shown from
   the market resolver, example from `allocate()` with estimated fee.
6. Business saved payment method (foundation #7, CONTRACT B.10): SetupIntent on the existing org Stripe customer
   (`OrgSubscription.stripeCustomerId`, create if missing), store default payment method id.

Accept when
- Specs with FakePaymentProvider: checklist states for every combination; cannot activate without payout verified,
  food safety, ≥1 site, ticked terms (R-ACT-01); new terms version forces re-acceptance; webhook signature failure → 400
  and no processing; duplicate webhook processed once.
- Manual: Stripe test mode — create account link, finish test onboarding, webhook flips status (documented steps in
  `docs/savers/DEPLOYMENT.md`).

---

## S5 — Listings: create, validate, publish, lifecycle, manage (B05–B10)
**Sessions:** S5a tasks 1–3 (model, rules, endpoints) · S5b tasks 4–7 (jobs, notifier, outbox hook, guards).
SPEC §5.2–§5.7, R-LST-01..34. Screens B05A–B10, B08A/B, B09.

Tasks
1. Prisma: `SaversListing` (with raw-SQL GIST index on `location`, partial index `WHERE status='LIVE'`, CHECK
   constraint on quantities), `ListingDeclaration`, `ListingEvent`, enum `SaversListingStatus`, `FoodDateType`.
   Add `snapshotGroupId`, `snapshotClusterId`, `snapshotTerritoryId` (`Int?`, no FKs, indexed) and stamp them at
   create from `EnterpriseScopeService.snapshotForSite(siteId)`, exactly like `food.listing.service.ts:241`, so
   moving a site to another group later never rewrites past reports (R-RPT-14).
2. Pure `listing.rules.ts`: validate (R-LST-01..06, R-LST-10), `useByInstant(foodDate, foodDateTime, siteTz,
   marketRule)`, `derivedStatus`, `remaining`, B09 tab mapping. Table-driven specs including DST changes in
   Australia/Melbourne and use-by without time.
3. `POST /savers/listings/estimate`, create draft, get, list (tabs), publish (declaration R-LST-07, snapshot product,
   copy site location, `saveAsProduct` → Product upsert), PATCH (R-LST-30, optimistic `version`), pause/resume,
   withdraw-unsold (R-LST-32, StockMovement), duplicate. Expose `ListingsService.pause(id, reason, actor)`,
   `resume(id, actor)` (S9 adds `remove()`, because it needs orders), with pause reasons `PauseReason { BUSINESS, MODULE_OFF,
   ADMIN_SUSPENDED, STORE_CLOSED }`. Portal PB2/PB3 call these. All writes in transactions with `SELECT … FOR UPDATE`
   on the listing row; every change → `ListingEvent` (R-LST-34).
4. Lifecycle jobs (`savers-listings` queue): delayed `listing.go_live` at `availableFrom`, `listing.end` at
   `collectionEnd`, `listing.expiring_notice` 30 min before end (R-LST-21); a 5-min sweep repairs missed transitions
   (R-LST-20). Jobs are idempotent (conditional updates).
5. Business notifications plumbing: `SaversNotifier` on top of `NotificationService` (business Firebase app) with
   types from SPEC §9 and push `data.type` values; respects preferences (S14 adds the editing UI; default all PUSH).
6. Outbox hook: on LIVE transition insert `savers.listing.published` (dispatcher arrives in S6; rows just accumulate
   safely if S6 not deployed). Add one helper `ListingsService.onRemainingChanged(tx, listing, before, after)` that
   every stock change calls (S7 reservation expiry, S9 cancel release). It emits socket `listing.updated` (after
   commit, S8 gateway) and, when `before = 0` and `after > 0` on a LIVE listing, outbox `savers.listing.restocked`
   with the same `data` fields as `listing.published`.
7. `@RequiresModule('SAVERS')`, `SaversEnabledGuard`, R-PERM-01..05 on every route.

Accept when
- Specs per rule ID (prices, qty, windows, use-by incl. no-time rule, discount min when set, declaration missing,
  not activated, module off, market draft, payout not ready, view-only, other org → 404).
- Concurrency spec: two PATCHes with the same `version` → one wins, other `SAVERS_VERSION_CONFLICT`.
- Lifecycle int-spec on the test DB: scheduled → live → ended by jobs; sweep fixes a missed job.
- Response JSON samples for B09 list and B10 detail pasted in the report, and `savers:contract:write` run for
  `business/listings-*.json` (B.2, B.3 shapes) once S6's script exists (re-run in S6).

---

## S6 — Internal API (HMAC), consumers, discovery, outbox → sv1
ARCHITECTURE §4, CONTRACT §C (discover, listings, sites), §F, R-DSC-01..04, R-SEC-01/03.

Tasks
1. `internal-api/hmac.guard.ts` (`InternalHmacGuard`): headers, ±300 s, Redis nonce `SET NX EX 600`, timing-safe,
   multiple active keys from `INTERNAL_HMAC_KEYS` = JSON `{ "<keyId>": { "client": "SV1"|"INDIA_WEB", "secret": "…" } }`
   with versioned key ids (`SV1_2026A`, `INDIA_WEB_2026A`). Rotation adds a second key id for the same client, and
   the old one is removed once callers switch; `@InternalClient('SV1'|'INDIA_WEB')` decorator; consumer context
   from `X-Saveful-Consumer` (`Consumer` upsert by `consumerRef`, update `displayName`).
2. Prisma: `Consumer`, `InternalApiKey` (optional — env keys are enough for v1; table for rotation). `OutboxEvent`
   and `OutboxService.add(tx, …)` already exist (created in S5 so listings could write events): build the dispatcher on them.
3. Discovery: `GET /internal/savers/discover` with PostGIS `ST_DWithin`/`ST_Distance` over LIVE listings in LIVE
   markets, all CONTRACT filters, sort options, pagination; card DTO (R-DSC-02); hides sold-out/paused/ended
   (R-DSC-04). `GET /internal/savers/listings/:publicId` (detail with site address/lat/lng, allergens, dates,
   storage, instructions, remaining, collection window, kind-specific reference price). Sites detail + batch.
4. Outbox: `OutboxService.add(tx, type, aggregate, payload)`; dispatcher worker (every 5 s + on-insert nudge) batching
   ≤ 50 events per POST to `SV1_EVENTS_URL` with HMAC signing (`SV1_HMAC_KEY_ID/SECRET`), backoff 1 m→6 h, 12 attempts,
   `DEAD` + alert log; admin-only replay endpoint `POST /admin/savers/outbox/:id/replay`.
5. Contract fixtures: script `npm run savers:contract:write` writes JSON for every §C/§F shape built so far from real
   int-spec responses into the **master** `~/Documents/saveful/savers-milestones/contracts/fixtures/` (path from env
   `SAVERS_MASTER_DIR`, skipped when unset), then `scripts/sync-docs.sh` copies them to every repo's
   `docs/savers/contracts/fixtures/`. The script also writes `business/*.json` for every §B route built so far
   (S4 activation, S5 listings, S3 products), so the Saveful-Business and portal tests have real shapes. Zod (add `zod`
   as a dependency) schemas in `src/modules/internal-api/contract/`; controller responses
   validated against them in specs. The HMAC vector `hmac.json` must verify in the guard spec.

Accept when
- E17 (bad signature, stale timestamp, replayed nonce, unknown key) → 401 `INTERNAL_AUTH_INVALID`; business JWT on
  `/internal/*` → 401.
- Discovery int-spec with PostGIS on the test DB: radius boundary, filters each, sort orders, sold-out hidden, DRAFT
  market hidden; query plan uses the GIST index (paste `EXPLAIN` summary).
- Outbox E18: dispatcher retries while a mock sv1 returns 500, delivers once it returns 200, marks DELIVERED; no event
  lost when the process restarts mid-batch.

---

## S7 — Checkout, reservations, payments, order paid
**Sessions:** S7a tasks 1, 2, 6 (orders, checkout, reference) · S7b tasks 3–5, 7–9 (webhooks, status, expiry, cards).
Foundation #4. SPEC §7, §8.1, R-ORD-01..11, R-INV-05. CONTRACT §C checkout/payment-status.

Tasks
1. Prisma: `SaversOrder`, `SaversOrderLine`, `OrderEvent`, `StockReservation`, `CollectionCode`,
   `CollectionAuthorisation`, enums for all states (SPEC §8.1). `SaversOrder` carries `snapshotGroupId`,
   `snapshotClusterId`, `snapshotTerritoryId` (indexed, no FKs), copied from the listing at checkout (R-RPT-14). `orders/order-state-machine.ts` with a transition
   table keyed by `module` (only SAVERS rows now) and a `transition(order, event)` guard used everywhere.
2. `POST /internal/savers/checkout`: Idempotency-Key (R-ORD-05); validate lines (same site, compatible windows,
   R-ORD-01), fulfilment type (DELIVERY → `SAVERS_DELIVERY_NOT_SUPPORTED`), terms (R-ORD-02), purchase limits (R-ORD-04),
   `expectedTotalMinor` (R-ORD-06); lock listing rows `FOR UPDATE` in id order (deadlock-safe); `quantityReserved += n`;
   order `PENDING_PAYMENT` with **all snapshots** (R-MKT-02); reservation `expiresAt = now + reservationTtlSeconds`;
   PaymentIntent via provider (customer per Consumer, ephemeral key, `setup_future_usage` only if `saveCard`,
   metadata `orderId`, `transfer_group`); persist `paymentIntentId` (R-ORD-07). Tax amount = GST included.
3. Payment webhook handling (`payments` queue): `payment_intent.succeeded` → read fee from balance transaction,
   convert reservation (reserved→sold), order AWAITING_COLLECTION, generate 6-digit code (crypto random, unique among
   ACTIVE codes **per site**, HMAC hash + encrypted copy with `SAVERS_CODE_ENC_KEY`), purchaser authorisation,
   `OrderEvent(PAID)`, outbox `savers.order.paid` (with receipt data R-ORD-10), business push `SAVERS_NEW_ORDER`,
   socket `order.created`. `payment_intent.payment_failed`/`canceled` → PAYMENT_FAILED + release (R-ORD-08).
   Late success after expiry (reservation released): if stock still available re-reserve and confirm; otherwise
   **refund immediately** and mark PAYMENT_FAILED with reason `STOCK_GONE` (never oversell).
4. `POST /internal/savers/orders/:id/payment-status`: retrieve PaymentIntent server-side and run the same idempotent
   handler (covers webhook delay on app return).
5. Reservation expiry: delayed job per reservation + 1-min sweep; release stock, cancel PaymentIntent (ignore if
   already succeeded → handled by webhook path).
6. Order reference generator (R-ORD-11) with retry on unique collision; `shortRef`.
7. Saved cards (CONTRACT §C `GET/DELETE /internal/savers/payment-methods`): list the Consumer's Stripe customer
   payment methods (`id, brand, last4, expMonth, expYear`), detach on delete (only the caller's own). The A4 saved card
   and sv1 V5 proxy depend on this.
8. Reservation expiry and failed payment release call `ListingsService.onRemainingChanged` (restock event, socket).
9. Run `savers:contract:write` for `internal/checkout.json`, `internal/payment-status.json`, `internal/payment-methods.json`.

Accept when
- E1 (20 parallel checkouts / 5 units), E2 (expiry), E3 (duplicate webhooks), E11 (price change while reserved)
  pass on the test DB with FakePaymentProvider.
- Late-success-after-expiry spec (both branches). Idempotency: same key/body → same order; different body → 409.
- Snapshots spec: market change after order creation doesn't affect the order (E14).
- E22 (restock event once on reservation expiry).
- Saved cards: list returns only the caller's cards; deleting another consumer's card → 404.
- R-INV-01..06 (inventory never oversold, reserved/sold counts) covered by E1 + a counts invariant spec.

---

## S8 — Collections, codes, redemption, no-shows, payouts, realtime
**Sessions:** S8a tasks 0–3 (tables, business + internal endpoints, redemption) · S8b tasks 4–5 (no-show, payouts) · S8c tasks 6–8 (socket, notifications, fixtures).
SPEC §8.2, §8.3, §8.4 (no-show), §8.5 (payout), R-COL-01..11, R-ORD-30/31, R-PAY-01/06. Screens B11, B11.1, B12,
B13, B14, B15; consumer C10/C11 via internal API.

Tasks
0. Prisma (moved here because S8 writes them first): `FoodOutcome`, `Payout` (`kind PAYOUT|REVERSAL`,
   `status PENDING|PROCESSING|PAID|FAILED`, one `PAYOUT` per order (partial unique on `orderId`), `amountMinor`,
   `idempotencyKey` and `providerTransferId` unique, `attempts`; ARCHITECTURE/SPEC model, corrected 2026-12-13),
   `LedgerEntry`, `ConsumerFlag`. S9 and S11 only add columns to them.
1. Business endpoints (CONTRACT B.5): collections view (site tz day boundaries; just collected = last 30 min),
   preparation summary, verify-code (site-scoped, attempts counter in Redis per `site:{id}` 5/10 min → lock 15 min,
   distinct errors R-COL-03), handover (redeem method `RETAILER_CODE`, `receiptAckState=PENDING`), allow-late
   (R-ORD-31, max 60 min, before no-show final).
2. Internal endpoints: order status (lightweight), redeem (consumer swipe; caller must hold ACTIVE authorisation;
   window check uses `collectionStart ≤ now ≤ max(collectionEnd, lateUntil)`), acknowledge-receipt (only the food
   recipient, only when `receiptAckState=PENDING`; sets `ACKNOWLEDGED`, outbox `savers.order.receipt_acknowledged`,
   idempotent; never touches redemption or payout).
3. `RedemptionService.redeem(orderId, actor, method, idempotencyKey)`: single conditional UPDATE … RETURNING
   (R-COL-05) + void authorisations & code + `OrderEvent(REDEEMED)` + `FoodOutcome(SOLD_TO_CONSUMER)` (weight from
   lines) + outbox `savers.order.collected` (full payload per CONTRACT §F: lines with `lineId`, `foodDateType`,
   `foodDate`, prices, kind; `receiptAckRequired = method == RETAILER_CODE`) + enqueue payout — all in one transaction; on 0 rows return the actual
   state with the right error code.
4. No-show: delayed job at `collectionEnd + noShowGraceMinutes` (re-scheduled when `lateUntil` set) + 5-min sweep;
   conditional update → NO_SHOW, void auth/code, outbox `savers.order.no_show`, business push `SAVERS_NO_SHOW`,
   enqueue payout (R-ORD-30), consumer flag counter (R-ORD-35), socket `order.no_show`.
5. Payout worker (`savers-payouts` queue): compute `allocate()` from order snapshot + actual fee → persist shares and
   donation → provider `transfer` with idempotency `payout:{orderId}` and `source_transaction` → `Payout(PROCESSING)`;
   failure → FAILED + retry with backoff (same idempotency key) + business push `SAVERS_PAYOUT_FAILED` after final
   failure; Connect `payout.paid/failed` webhooks → PAID/FAILED (map transfers via payout balance transactions).
   `LedgerEntry` rows for every movement (R-PAY-08).
6. Realtime: `savers.gateway.ts` `/savers` namespace with JWT auth and site-room authorisation (ARCHITECTURE §7);
   emit events after commit: `order.created` (S7), `order.collected`, `order.no_show`, `listing.updated` (via
   `onRemainingChanged`). S9 adds `order.cancelled`.
8. Run `savers:contract:write` for `business/collections-*.json` and `events/savers.order.collected.json`.
7. Business notifications: `SAVERS_WINDOW_STARTING` (15 min before each window with orders), `SAVERS_NO_SHOW`.

Accept when
- E4 (10 parallel redeems, swipe + handover mix → exactly one), E5, E6, E8 pass.
- E21 + acknowledge-receipt spec: only after RETAILER_CODE handover, only the food recipient, twice → one event; swipe
  orders reject it.
- Payout specs: exactly one transfer per order across retries/restarts; amounts = `allocate()`; donation recorded;
  failure path retries with the same idempotency key.
- B11/B12 JSON samples match CONTRACT B.5 (no consumer PII — spec asserts no email/name/phone keys anywhere in response).
- Socket int-spec: unauthenticated rejected; user of site A can't join site B; `order.collected` received after redeem.

---

## S9 — Cancellations, refunds, store closure, business charges, ledger, disputes
**Sessions:** S9a tasks 1–3 (refunds, cancellation, remove) · S9b tasks 4–6 (closure, single cancel, charges) · S9c tasks 7–8 (disputes, reconciliation).
SPEC §5.9, §8.4, §8.5, R-ORD-20/21, R-CLS-01/02, R-PAY-02..05, R-PAY-08.

Tasks
1. Prisma: `Refund`, `BusinessCharge` (`LedgerEntry` and `Payout` exist from S8).
2. `RefundService.refund(order, amountMinor, reason, businessCaused, actor, idempotencyKey)`: provider refund, state
   updates (`refundState`), allocation recompute (R-PAY-03), transfer reversal if paid out, donation recompute,
   `BusinessCharge` for business-caused fee share (R-PAY-04), ledger entries, outbox `savers.order.refunded`.
3. `OrderCancellationService.cancel(orderId, { by: CONSUMER|BUSINESS|ADMIN, reason, actor, idempotencyKey })`
   (shared by consumer, closure, and admin in portal PB2). It emits socket `order.cancelled` and calls
   `onRemainingChanged` when stock is released. Also add `ListingsService.remove(id, reason, actor)` (→ REMOVED per SPEC;
   open paid orders cancelled with `by: ADMIN`), used by portal PB2. Consumer cancel (internal): preview (eligibility + exact cutoff time in site tz) and cancel (R-ORD-20/21) → status
   CANCELLED_BY_CONSUMER, release stock back to listing **only if listing still LIVE/PAUSED/SOLD_OUT (SOLD_OUT becomes LIVE again) and before window end**,
   full refund, Saveful absorbs fee, outbox `savers.order.cancelled`, business push `SAVERS_ORDER_CANCELLED`.
4. Store closure (CONTRACT B.4): preview + close-today (R-CLS-01) in one transaction, refunds after commit via queue
   (idempotent per order), fees → BusinessCharge, purchasers notified, R-PERM-04, reasons required.
5. Business cancel single order (product unavailable) — from B10 "Can't supply today?" uses closure; admin cancel is portal PB2 (calls `OrderCancellationService`).
6. BusinessCharge settlement: netted from the next payout(s) (payout worker subtracts open charges, never below 0);
   after 30 days unrecovered → charge saved business method (foundation #7) via provider; failure → admin task.
7. Disputes: `charge.dispute.created/closed` → freeze pending payout / reverse transfer if lost (R-PAY-05), admin task.
8. Daily reconciliation job: compare ledger vs provider balance transactions for the previous day; mismatches logged
   as `RECONCILIATION_MISMATCH` alert with details.

Accept when
- E7, E9, E10 pass; refund idempotency (same key twice → one refund); business-caused fee charge maths spec; netting
  spec (charge larger than payout carries over); reconciliation spec with an injected mismatch.

---

## S10 — Gifts, nominees, ratings, consumer order views, anonymise
**Sessions:** S10a tasks 1–3 (invites, gift state, jobs, switch) · S10b tasks 4–6 (order views + labels, ratings, anonymise).
SPEC §8.6, §8.7 (ratings), §14, R-GFT-01..08, R-PST-02, R-SEC-02. CONTRACT §C orders/invites/ratings/anonymise.

Tasks
1. Prisma: `CollectionInvite`, `ItemRating`; `giftState` on order.
2. Invites: create (NOMINEE/GIFT; 32-byte random token, only hash stored; share URL
   `https://admin.saveful.app/savers/{collect|gift}/{token}`; `expiresAt = collectionEnd + grace`), new invite revokes
   previous (R-GFT-01), revoke, resolve (C09 payload — **never** price for GIFT, R-GFT-03), accept (creates
   recipient authorisation, `giftState=ACCEPTED`, `foodRecipient=recipient`), decline (R-GFT-05), expiry job, reminders
   60 min before window if unclaimed (outbox `savers.gift.reminder_due`), events `savers.gift.updated`. Purchaser loses
   swipe rights on a GIFT once accepted (only recipient may collect); for NOMINEE both purchaser and nominee may.
3. Switch existing order to nominee/gift before collection (R-GFT-08).
4. Consumer order list/detail (CONTRACT §C): scopes ACTIVE/PAST/GIFTS (sent and received), `consumerStatusLabel`
   derivation per SPEC §8.1 (pure + table-driven spec), role-aware fields (code only for ACTIVE authorisation holders).
5. Ratings: upsert by (orderLine, consumer); only food recipient of a COLLECTED order (`SAVERS_RATING_NOT_ALLOWED`
   otherwise, incl. nominees).
6. Anonymise (R-SEC-02): null `displayName`, keep orders, mark `anonymisedAt`; revoke active invites/authorisations;
   cancel+refund future non-collected orders per cancellation policy (ask before deviating).

Accept when
- E12, E13 pass; label derivation table covers all 12 C12 labels; gift recipient never sees price in any response
  (spec greps the JSON); rating rules spec; anonymise spec.
- `savers:contract:write` run for `internal/orders-*.json`, `internal/invites-*.json`, and the gift/issue events.

---

## S11 — Remaining food, Connect handoff, outcomes ledger, MFC, issues, recalls
**Sessions:** S11a tasks 1–4 (remaining, Connect, outcomes) · S11b task 5 (MFC) · S11c tasks 6–8 (issues, flags, recalls).
Foundation #6. SPEC §10, §8.4 (issues), R-CON-01..03, R-MFC-01..03, R-ORD-33..36, R-LST-22.

Tasks
1. Prisma: `SaversConnectLink`, `SupportIssue` (incl. `proposedRefundMinor`, `businessCaused`, `resolution`),
   `SaversRecall`; add `reviewedAt`, `reviewedBy`, `reviewNote` to `ConsumerFlag` (S8). `FoodOutcome` exists from S8.
2. `OutcomeService.record(...)` with unique `(sourceType, sourceId, pathway)`; root-listing attribution for relists
   (R-MFC-02). S8's collected and no-show outcomes go through it. Withdraw-unsold, store closure and admin remove write
   no outcome (no final pathway is known): only an explicit B16 close and a collected donation do (decided in S11a;
   there was no S9 "withdrawn" hook).
3. Remaining (B16): `GET /savers/listings/:id/remaining`, relist (new listing with `relistOfId`, `rootListingId`,
   fresh declaration, R-LST-22), donate (R-CON-01: call `FoodListingService.createListing` inside the same request with
   CONNECT gate; kg from netWeightKg or provided; `SaversConnectLink`; StockMovement DONATED), close with outcome.
   No-show units become eligible only after explicit "I have checked it is still available and safe" flag.
4. Connect completion hook: when a linked `FoodClaim` becomes COLLECTED (existing claims service), record
   `FoodOutcome(DONATED)` with recipient; B23 reads from this (R-CON-03).
5. MFC: expose outcomes to MFC insights (read-only query by site/period/pathway) — extend `make-food-count` insights
   to include a "Savers" line where the org has MFC; sold ≠ loss (R-MFC-03). Coordinate with existing MFC spec.
6. Issues: internal create (R-ORD-33 window check, presigned photo upload), business list/reply/accept-refund
   (CONTRACT B.6), state machine OPEN→AWAITING_BUSINESS→AWAITING_ADMIN→RESOLVED; outbox `savers.issue.updated`;
   business push `SAVERS_ISSUE_RAISED`. Admin resolve lives in S13 (calls RefundService).
7. Flags (R-ORD-35): recompute counters on no-show/issue; create `ConsumerFlag` at threshold.
8. Recalls (R-ORD-36): business `POST /savers/recalls` **and** admin `POST /admin/savers/recalls` (Saveful-initiated,
   `PlatformAdminGuard`, reason required) share one `RecallService` → remove listings with that batch, find PAID+ orders with lines
   of that batch, outbox `savers.recall.issued`, audit.

Accept when
- E15, E20 pass; donation creates a real Connect listing visible to charities (int-spec through FoodListingService);
  outcomes never double count (relist chain spec); issue window spec (24 h after window end); flag threshold spec.

---

## S12 — Insights, payments reporting, CSV (B17–B23, D01–D03)
**Sessions:** S12a tasks 1, 3 (query layer, buyer CTE) · S12b tasks 2, 4 (endpoints, payments) · S12c task 5 (performance).
SPEC §12 R-RPT-01..11, CONTRACT B.7.

Tasks
1. `savers/insights/` query layer: one `InsightsQuery` (scope resolution → site ids, period in site tz, filters)
   used by every endpoint, with every filter the app **and** portal need from day one: `siteId|all`, `from/to`,
   `state`, `categoryKey`, `kind`, `status`, `sort`, `prior` (previous equal-length period), the enterprise
   structure filters `groupId`, `clusterId`, `territoryId` (the client's "departments" = existing enterprise Groups /
   Clusters / Territories, R-RPT-14: filter on the orders' and listings' `snapshot*Id` columns, as
   `mfc-insights.service.ts:280` does; validate the id belongs to the caller's org; only for enterprise orgs, else
   400 `SAVERS_ENTERPRISE_ONLY`; intersect with the caller's reach from `EnterpriseScopeService.getAllowedSiteIds`), and a **platform**
   scope (all orgs, per currency) for admin. Basir builds the full DTO here, so PB1 never edits this layer. SQL via
   Prisma `$queryRaw` with parameterised CTEs (cohort, sold, collected, buyers). Put
   **definitions** in `insights.definitions.ts` with the R-RPT text so app/web show the same tooltips.
2. Endpoints B.7 for the app (overview, sales-activity DAY/WINDOW, types, top-sellers, customers, payments,
   donations) and a shared `csvExport(rows, columns, filters)` helper in `insights/csv.ts` (`text/csv`, UTF-8 BOM,
   header comment with filters). **(→ PB1)** D-only endpoints (`outcomes`, `needs-attention`, `sites`), the extra
   D-tab filters (`state`, `sort`, `prior`) and every `export.csv` route are built in PB1.
3. Buyer classification (R-RPT-07) as a CTE with first qualifying order per buyer; min cohort rule for exports (R-RPT-10).
4. Payments list with statuses (R-PAY-06), tap-to-expand breakdown fields, donation info line (R-PAY-07).
5. Performance: indexes for `(organisationId, siteId, collectionStart)`, `(siteId, status, collectionStart)`; p95 <
   500 ms for a 90-day enterprise query on fixture data of 200k orders (seed script `savers:perf-fixtures`, local only).

Accept when
- E16: fixture reproducing the brief's illustrative dashboard returns exactly gross $480, retail $1,440, 100 listed,
  80 sold (80%), 40/40, 60 buyers 40% repeat, net $368 (with fixture fees), 14 kg donated.
- Perf: p95 < 500 ms for the 90-day enterprise query on `savers:perf-fixtures` (paste timings).
- `savers:contract:write` run for `business/insights-*.json` and `business/payments.json`.
- First-time/repeat mutual exclusivity spec; gift recipients not counted; no-shows excluded from food saved; sold ≠
  collected; CSV totals equal JSON totals.
- Structure filters: an enterprise fixture with 2 groups × 2 clusters returns per-group totals that sum to the
  enterprise total; moving a site to another group after an order keeps that order in the old group; a group id
  of another org → 404; a non-enterprise org passing `groupId` → 400 `SAVERS_ENTERPRISE_ONLY`.

---

## S13 — Admin (D05, D06, Savers tabs), statements, analytics API for D04
SPEC §13, R-MOD-05, R-PAY-07, CONTRACT §D, §E.

Tasks
1. **(endpoints → PB2)** Admin services for CONTRACT §E CONTRACT §E (except modules/prices = PB3, recalls = S11, outbox replay = S6) with `PlatformAdminGuard`; reason required on every write (`SAVERS_REASON_REQUIRED`);
   audit with before/after (`COMMERCIAL_SETTINGS`, `SAVERS`, `MODULES`).
2. **(endpoint → PB2)** Market settings write = new `MarketSettingVersion` (effective date, reason); history endpoint for D05 "Change
   history"; validation (bps ranges, recipient required when donation on).
3. **(endpoint → PB2)** Orders admin: search by reference, timeline (OrderEvent), cancel (`OrderCancellationService`), refund (RefundService).
4. **(endpoint → PB2)** Issues admin: propose refund (→ business sees in B24), resolve (refund/no refund, businessCaused), notify.
5. Monthly statement job (1st of month, org tz): per org commission, fees, refunds, donation line → stored JSON + CSV
   + email to org admins; `GET /savers/statements` and `GET /savers/statements/:id/export.csv` (CONTRACT B.11).
   Prisma `SaversStatement` (`organisationId`, `period` YYYY-MM unique per org, `currency`, `totalsJson`, `csvKey`,
   `emailedAt`).
6. Internal analytics API for saveful-india-web (CONTRACT §D, HMAC client `INDIA_WEB`), per-currency totals,
   `purchasers` list for Mongo joins, CSV. Run `savers:contract:write` for `analytics/*.json`.

Accept when
- Basir's tasks 5–6: statement job spec (org tz, month boundary); analytics numbers equal insights numbers for the same
  fixture; per-currency never summed. Tasks 1–4 are accepted in portal PB2.

---

## S14 — Listing efficiency & preferences
SPEC §5.8, §8.3 (brief), §9 (business prefs). CONTRACT B.3 recurring/bulk/site settings, B.2 import, B.9.

Tasks: recurring rules (generation 24 h ahead, confirm push `SAVERS_RECURRING_CONFIRM`, autoPublish with 7-day
declaration renewal), bulk listing (per-row validation, partial success report), CSV product import job with
row errors (endpoint in PB1), standard image library in taxonomy, site default windows/instructions, notification preferences
(push/email/both/off per type, enforced by `SaversNotifier`), duplicate already in S5.

Prisma: `RecurringListingRule` (`siteId`, `productId?`, `template Json`, `daysOfWeek`, `generateAt`, `autoPublish`,
`declarationRenewedAt`, `active`), `SiteSaversDefaults` (`siteId` unique, default windows, instructions),
`BusinessNotificationPreference` (`userId`, `type`, `channel`), `ProductImportJob` (`id`, `organisationId`,
`idempotencyKey` unique per org, `status`, `rowsOk`, `rowsFailed`, `errors Json`); the image library is config (S3 keys).
Build in three sessions: **S14a** recurring rules; **S14b** bulk listing + site defaults + image library;
**S14c** notification preferences (`ProductImportJob` table only; the import job itself is portal PB1).

Accept when:
- S14a: generation timing across DST, confirm-or-skip, auto-publish blocked after 7 days without renewal.
- S14b: bulk partial failures return per-row errors, and defaults prefill.
- S14c: prefs are honoured (no push when OFF, email when EMAIL), and the `ProductImportJob` migration applies.

---

## S15 — Hardening & release
Tasks: complete E1–E20 suite green; contract check script (`test/savers.contract.check.ts`) green against fixtures;
k6 load test (needs the `k6` binary: `brew install k6`, not an npm package; `test/load/savers-checkout.js`: 200 concurrent buyers on 50 listings; redeem burst) — no oversell, p95
checkout < 800 ms, zero 5xx; `npm run docs:openapi` + `docs/API.md` update; `docs/savers/DEPLOYMENT.md` (migration
names, env vars: `SAVERS_ENABLED`, `PAYMENTS_PROVIDER`, `STRIPE_PAYMENTS_WEBHOOK_SECRET`, `STRIPE_CONNECT_WEBHOOK_SECRET`,
`INTERNAL_HMAC_KEYS`, `SV1_EVENTS_URL`, `SV1_HMAC_KEY_ID`, `SV1_HMAC_SECRET`, `SAVERS_CODE_ENC_KEY`,
`SAVERS_CODE_HMAC_PEPPER`, `PLATFORM_ADMIN_BOOTSTRAP_SECRET`, `PORTAL_ORIGIN`; Stripe dashboard setup; rollback SQL); walk `QA.md` §1.

Accept when: all gates in TESTING §1–§5 pass on a DB the user confirmed; QA rows ticked; deployment doc reviewed.

---

## S16 — Module billing & monthly tax invoice
**Sessions:** S16a tasks 1–3 (data, billing code, opt-in) · S16b tasks 4–6 (upgrades, downgrades, monthly invoice) ·
S16c task 7 (failed payments). SPEC R-MOD-05..07, D12. Client answers: `CLIENT_QUESTIONS.md` Q1–Q3 (Dec 2026).

What exists today (read first): `src/modules/billing/` bills one Stripe subscription per org for a **plan**, with a
site quantity (`syncSiteQuantity`, `buildRecurringPriceData`). `changePlan` already **upgrades immediately**
(`applyImmediateChange`, `proration_behavior: 'always_invoice'`) and **schedules downgrades for period end**
(`scheduleChangeAtPeriodEnd`, Stripe subscription schedules). `stripe-webhook.service.ts` `onInvoiceFailed` marks the
subscription `PAST_DUE` but tells nobody. S16 reuses all of this; it does not build a second billing system.

Client rules (binding):
- **Opt-in only (Q1):** orgs on a plan stay on it. They move to module billing only when they choose to.
- **Charged at the start of the month (Q2).** Turning a module on mid-month: access straight away and the extra is
  charged straight away. Turning one off mid-month: no refund; it stays on until the end of the month already paid,
  then switches off.
- **One invoice per org per month (Q2 + intro):** multi-site and enterprise orgs get every site on one invoice.
- **Billing code per site:** Saveful fills it in at set-up; it appears on that site's invoice lines.
- **Failed payment (Q3):** notify the business that the payment failed and ask them to check their card details.

Tasks
1. Prisma: `Organisation.billingModel BillingModel { PLAN, MODULES } @default(PLAN)` (backfill PLAN for everyone);
   `Site.billingCode String?` (≤ 40 chars, free text); `SiteModule.offFrom DateTime?` (scheduled switch-off).
2. Billing code: `PUT /admin/sites/:siteId/billing-code` `{ billingCode, reason }` (PlatformAdminGuard, audit
   `MODULES`), also accepted in the existing admin site-create/update DTO. Read-only for enterprise users
   (`GET /savers/modules` returns it per site). (portal UI: PF5.)
3. Opt-in: `POST /billing/modules/switch` (org admin / enterprise SUPER_ADMIN) with `{ confirm: true }` → returns a
   preview first when `confirm` is false (`previewMonthlyFee()` + what the current plan costs). On confirm: release any
   plan schedule (`releaseSchedule`), replace the subscription items with one item per (site, `ModulePriceKey`)
   from task 5, set `billingModel = MODULES`, audit. Platform admin can do the same for an org on request
   (`POST /admin/organisations/:orgId/billing/modules-switch` `{ reason }`). PLAN orgs are never touched by any job.
4. Upgrades (MODULES orgs): `ModuleSwitchService.apply` turning MFC/CONNECT **on** for a site (or MFC_CONNECT
   replacing a single module) → access immediately and update the subscription item with
   `proration_behavior: 'always_invoice'`, the same call style as `applyImmediateChange`, so Stripe charges the rest of the
   current month now. The SAVERS module is free (commission only) and never touches billing.
5. Downgrades (MODULES orgs): turning a paid module **off** → set `SiteModule.offFrom` = first day of next month in the
   org timezone, keep access until then (`ModuleAccessService.isEffective` treats `offFrom > now` as on), and put the
   item change in a subscription schedule phase starting that day (reuse `scheduleChangeAtPeriodEnd` helpers). No
   refund, no credit. Turning it back on before `offFrom` clears the schedule. A job at 00:05 org time applies `offFrom`.
6. Monthly invoice: subscription billing anchor = the 1st of the month (org timezone) at opt-in. Each item's
   description = `"<Site name> · <Module>"` + `" · <billingCode>"` when set, so Stripe's single tax invoice lists
   every site and module (GST per market, as plan billing does today). Enterprise prices from `ModulePrice` org rows.
   Savers commission stays on the S13 statement, never on this invoice.
7. Failed payment: extend `onInvoiceFailed` (PLAN and MODULES orgs alike) to send, once per invoice attempt, an email +
   in-app notification to the org's admins: "Your Saveful payment didn't go through. Please check your card details."
   with a link to the existing billing page (update card). Copy goes to sign-off (no design). `invoice.paid` after a
   failure sends "Payment received, thanks". Access rules on `PAST_DUE` stay exactly as today (do not add suspension).
   Platform admin list `GET /admin/billing/past-due` (org, amount, since, attempts) for follow-up.

Accept when
- Opt-in: a PLAN org is unchanged by every job and endpoint until it confirms; after confirm, a Stripe test-mode org
  with 8 sites and D06 prices gets one invoice for `$882` with 8 site lines carrying billing codes where set.
- Mid-month upgrade on the 15th → an immediate prorated invoice and access the same minute; mid-month downgrade → no
  credit, access until the 1st, item gone on next month's invoice; re-enabling before the 1st cancels the change.
- `invoice.payment_failed` webhook (replayed twice) → one notification per attempt, no duplicate; `invoice.paid` → the
  thank-you notification; `PAST_DUE` gating unchanged (regression on `billing.service.spec.ts` and the webhook spec).
- Billing code: platform admin sets it (audited); enterprise users get 403 on write.

---

# Portal endpoints (PB1–PB3): also Basir, inside svforb

These are the svforb endpoints that only the Saveful-enterPrise portal calls. They were first planned for a portal
engineer; **all svforb backend is now Basir's** (decision Dec 2026), so they are built here, in the order shown in
the status table, and handed over to the portal team with an API handoff (`API_HANDOFF.md`). Code lives in
`src/modules/savers/insights/portal/`, `src/modules/savers/admin/` and `src/modules/savers/modules-admin/`, using
the same rules and gate as every S milestone. They need **no new migrations**: every table comes from the S milestones.

## PB1 — Portal endpoints: D-tab data, exports, product CSV import (after S12, S14c)
CONTRACT B.7 (+ B.2 import); SPEC §12 R-RPT-01..11. Code: `src/modules/savers/insights/portal/` (endpoints) and
`src/modules/savers/products/import/`. S12 builds the `InsightsQuery` layer, the definitions and B17–B23. PB1 adds
the D-only endpoints and filters on top of the **same** layer, so app and portal numbers can never differ.

Tasks
1. `GET /savers/insights/outcomes` → `{ soldToCustomersKg, soldToBusinessesKg, donatedKg, mfcRecordedKg }` (from the
   S11 outcomes ledger, through `InsightsQuery`).
2. `GET /savers/insights/needs-attention` → `{ awaitingCollectionNow, listingsEndingWithStock, leftoverNotDonated,
   failedPayouts, issuesToReply }`. Each is a count in scope; "now" uses each site's timezone.
3. `GET /savers/insights/sites` → `rows[{siteId, siteName, state, salesMinor, unitsSold, sellThroughPct, collectedPct,
   foodSavedKg, donatedKg, netEarningsMinor}]` + `summary {sitesSold, sitesDonated, topSite {name, salesMinor},
   lowestSellThroughSite {name, sellThroughPct}}`. A single-site org gets 403 `SAVERS_MULTI_SITE_ONLY` (D03 is multi-site only).
4. Filters on every D-tab endpoint, passed straight to S12's `InsightsQuery` DTO (it already supports them; do not
   edit the layer): `siteId=all|<id>`, `state`, `categoryKey`, `kind`, `status` (payments only),
   `sort=SALES|SELL_THROUGH|FOOD_SAVED` (sites only), `prior=true` adds a `prior` object with the previous
   equal-length period's figures (for "+$2,460 vs prior 30 days"), and the enterprise structure filters
   `groupId`, `clusterId`, `territoryId` (R-RPT-14; the client's "departments"). `/sites` rows also return
   `groupName`, `clusterName`, `territoryName` from the site's current placement.
5. Exports: `GET /savers/insights/:section/export.csv` for `overview|outcomes|sites|customers|donations|listings` and
   `GET /savers/payments/export.csv`, using S12's `csvExport()`: UTF-8 BOM, a header comment with the filters, the same
   numbers as the JSON, and the R-RPT-10 minimum-cohort rule. `Content-Disposition` filename
   `saveful-savers-<section>-<from>-<to>.csv`. Excel ("Download Excel" on D03/D07) is built **client-side** (PF1), with no endpoint.
6. Product CSV import (CONTRACT B.2): `POST /savers/products/import` (multipart, ≤ 2 MB, ≤ 2,000 rows, columns exactly
   as CONTRACT) → BullMQ job `savers-product-import` → each row validated through `ProductsService` (S3) and created
   in its own transaction. Rows that fail are collected as `{row, field, code}` and never stop the job. Job state lives
   in the `ProductImportJob` table (S14c). `GET /savers/products/import/:jobId` → `{ status, rowsOk, rowsFailed, errors }`.
   Re-uploading with the same `Idempotency-Key` returns the same `jobId` (unique `(organisationId, idempotencyKey)`).
7. Roles: ORG_ADMIN, enterprise SUPER_ADMIN and view-only ENTERPRISE_ADMIN read all org sites; SITE_ADMIN/STAFF
   read only their sites (another site → 404 `SAVERS_FORBIDDEN_SITE`); import needs ORG_ADMIN/SUPER_ADMIN/SITE_ADMIN
   (view-only → 403 `SAVERS_VIEW_ONLY`).

Accept when `*.int-spec.ts` covers:
- the E16 fixture, where D-tab totals equal the B17 overview totals;
- the `prior` delta on a two-period fixture, and single-site 403 `SAVERS_MULTI_SITE_ONLY` on `/sites`;
- `groupId` / `clusterId` / `territoryId` on every D-tab endpoint: per-group totals sum to the enterprise total, and
  another org's group id → 404;
- `sort` order, and CSV totals equal JSON totals (parse the CSV in the test);
- import with 3 good and 2 bad rows (2 errors with row numbers, 3 products created) and the 2,001-row rejection;
- SITE_ADMIN site scoping and view-only import 403.

Then run `savers:contract:write` for `business/insights-*.json`.

## PB2 — Portal endpoints: admin Savers APIs + market settings (after S13 tasks 5–6)
**Sessions:** PB2a tasks 1–3 (write rules, overview, businesses, listings) · PB2b task 4 (markets) · PB2c tasks 5–6 (orders, issues, flags).
CONTRACT §E (all routes except modules/prices, which are PB3, `POST /admin/savers/recalls` (S11) and
`POST /admin/savers/outbox/:id/replay` (S6));
SPEC §13. Code: `src/modules/savers/admin/`. Every controller uses `PlatformAdminGuard` + `SaversEnabledGuard`.

Tasks
1. **Write rules** (one shared `AdminWriteInterceptor` or helper): `reason` required, 3–500 chars, otherwise 400
   `SAVERS_REASON_REQUIRED`. Audit before/after in the same transaction, with area `SAVERS` (orders, listings,
   businesses, issues, flags, outbox) or `COMMERCIAL_SETTINGS` (markets).
2. **Overview & businesses:** `GET /admin/savers/overview` (marketplace KPIs via `InsightsQuery` with platform scope,
   per currency); `GET /admin/savers/businesses?status=`; `POST …/businesses/:orgId/suspend|unsuspend` `{reason}`.
   Suspend sets `SaversActivation.saversSuspendedAt/Reason` (S4 columns) and pauses all the org's LIVE/SCHEDULED
   listings via `ListingsService` (`PauseReason.ADMIN_SUSPENDED`; unsuspend clears the columns and resumes only
   listings paused for that reason); paid orders stay valid. A suspended org's publish → 403 `SAVERS_NOT_ACTIVATED`.
3. **Listings:** `GET /admin/savers/listings?q=&status=`; `POST …/listings/:id/remove` `{reason}` → `ListingsService.remove`
   (open orders follow S9 cancellation rules, which already exist; don't reimplement).
4. **Market settings (D05):** `GET /admin/savers/markets` (status `LIVE|DRAFT|NOT_SET_UP`), `GET …/markets/:code`,
   `POST …/markets/:code/settings` `{…settings, effectiveFrom, reason}` creates a **new** `MarketSettingVersion`
   (never updates a row). `effectiveFrom` must be ≥ tomorrow in the market timezone. Body = every editable `Market`
   setting from SPEC §3 (`commissionBps`, `donationEnabled`, `donationShareBps`, `donationRecipientName`,
   `estimatedFeeBps`, `estimatedFeeFixedMinor`, `cancellationCutoffMinutes`, `noShowGraceMinutes`,
   `reservationTtlSeconds`, `issueReportWindowHours`, `purchaseLimitsEnabled`, `defaultMaxPerCustomer`,
   `minBagDiscountBps`, `minItemDiscountBps`, `minOrderTotalMinor`, `noShowFlagThreshold`, `issueFlagThreshold`,
   `flagWindowDays`, `allergenLabels`, `dateRules`, `status`), partial updates allowed. Validation: bps 0–10000,
   minutes/hours > 0, a recipient is required when donation is on. The response includes `preview` for a $10
   order from `allocate()`. `GET …/markets/:code/history` joins versions to audit rows (who, when, reason).
5. **Orders:** `GET /admin/savers/orders?q=` (full `SV-XXXXXX` reference or short ref); `GET …/orders/:id` with the timeline
   from `OrderEvent`; `POST …/orders/:id/cancel` `{reason}` → `OrderCancellationService.cancel` (`by: ADMIN`);
   `POST …/orders/:id/refund` `{amountMinor, businessCaused, reason}` → `RefundService` (≤ refundable remaining,
   otherwise 400 `SAVERS_REFUND_EXCEEDS_REMAINING`). Detail includes `outbox[]` (CONTRACT §E) for the PF4 Replay button.
6. **Issues & flags:** `GET /admin/savers/issues?status=`; `POST …/issues/:id/propose` `{refundMinor}` (business sees it
   in B24); `POST …/issues/:id/resolve` `{resolution, refundMinor?, businessCaused}` → refund via `RefundService` and
   outbox `savers.issue.updated` (stores `proposedRefundMinor` on `SupportIssue`); `GET /admin/savers/flags`;
   `POST …/flags/:id/review` `{note}` (sets `ConsumerFlag.reviewNote/reviewedAt/reviewedBy`).

Accept when `*.int-spec.ts` covers:
- non-admin 403 on every route, and a missing reason giving 400 on every write;
- an audit row per write, and a rolled-back audit when the action fails;
- version effective-dating (an order paid before `effectiveFrom` keeps the old rate), and the D05 preview
  `$10 at 20%/10% → $7.60 / $1.90 / $0.19`;
- suspend pauses listings and blocks publish; refund over the remaining amount → `SAVERS_REFUND_EXCEEDS_REMAINING`;
- no consumer PII field in any response (snapshot of keys).

## PB3 — Portal endpoints: modules & enterprise prices (right after S2)
CONTRACT B.8 + §E (`/admin/organisations/:orgId/modules|prices|monthly-fee-preview`); SPEC R-MOD-01..05. Code:
`src/modules/savers/modules-admin/`. S2 provides the tables, `ModuleAccessService`, the pure
`previewMonthlyFee()` and the SAVERS-off hook. PB3 adds the HTTP layer and price writes.

Tasks
1. `GET /savers/modules` (enterprise SUPER_ADMIN or ENTERPRISE_ADMIN read; own org) → CONTRACT B.8 shape using
   `previewMonthlyFee()`; `monthlyFeeFrom` = first day of next month in org timezone; plus `billingModel` and each
   site's `billingCode` (read-only, from S16).
2. `PUT /savers/modules` `{ org?, sites?: [{siteId, module, enabled}] }` (SUPER_ADMIN only; ENTERPRISE_ADMIN →
   403 `SAVERS_VIEW_ONLY`; a site of another org → 404). Calls `ModuleSwitchService.apply()` (S2), which handles the
   transaction, the audit row (`MODULES`) and the SAVERS-off hook (that site's LIVE/SCHEDULED listings → PAUSED
   `MODULE_OFF` immediately; paid orders untouched). Return the recalculated preview.
3. Admin: `GET/PUT /admin/organisations/:orgId/modules` (same as above, `PlatformAdminGuard`, `reason` required).
4. Prices: `GET /admin/organisations/:orgId/prices` and `POST` `{ items: [{ priceKey: MFC|CONNECT|MFC_CONNECT|
   SELL_MORE, siteId?, amountMinor }], saversCommissionBpsOverride?, effectiveFrom, reason }` (`siteId` omitted = org
   default; SELL_MORE is org-level only). `effectiveFrom` must be the first day of a future month in org timezone.
   Writes new `ModulePrice` rows (append-only, never updates) and, for the commission override, a new `OrgFeeOverride`
   (module SAVERS) in the same transaction + audit (`COMMERCIAL_SETTINGS`). Optional `sellMoreAgreement {
   monthlyFeeMinor, creditAgainstCommission, commissionBps, onboardingFeeMinor }` writes a `SellMoreAgreement` row
   (stored and shown on D06; nothing charged yet).
5. `GET /admin/organisations/:orgId/monthly-fee-preview?asOf=` → lines per site + total, current vs next month.

Accept when specs reproduce the deck examples through HTTP:
- D06 `$882` (5×$129 + 2×$79 + 1×$79, prices effective 1 Jan 2027) and "now $1,032" = the **current** month under
  the prices effective today. The fixture seeds current prices both $147 / single $99 (5×147 + 3×99 = 1,032) and new
  prices both $129 / single $79 from 2027-01-01, same switches;
- D07 `$981` with Sell More `$99`.

Also: E19 (switching Savers off at a site pauses its listings, and a paid order is still collectable); ENTERPRISE_ADMIN
gets 403 on PUT; non-admin gets 403 on admin routes; a mid-month `effectiveFrom` gives 400; audit rows are written.
