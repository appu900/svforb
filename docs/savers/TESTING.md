<!-- Synced copy of ~/Documents/saveful/savers-milestones/TESTING.md. Edit the master, then run scripts/sync-docs.sh. -->

# Saveful Savers — Testing & quality gates (v1.0)

A milestone is **not done** until its gates pass and its report proves each acceptance bullet with a test name.

## 1. Definition of done (every milestone, every repo)
1. Typecheck + lint + build pass (commands per repo below). No new `any` in exported types, no `@ts-ignore`.
2. New logic has tests; every **R-rule** the milestone enforces has at least one test named after it
   (`it('R-COL-05 redeems exactly once under concurrent swipes', …)`).
3. Money, stock, redemption, refunds, payouts: **concurrency and idempotency tests are mandatory** (see §4).
4. No secrets printed or committed; no writes to any database the user has not confirmed as local/test.
5. Contract unchanged, or `CONTRACT.md` updated in the master and synced to all repos in the same change.
6. Report: files changed, each acceptance bullet → ✅ + test name, commands + pass counts, deferred items.

## 2. Per-repo commands and test stack

| Repo | Stack | Gate commands |
|---|---|---|
| svforb | Jest 29 + ts-jest + supertest; **real Postgres+PostGIS and Redis in Docker** for integration/e2e | `npm run lint && npm run build && npm test && npm run test:savers:int && npm run test:savers:e2e` |
| sv1 | Jest + `mongodb-memory-server` (replica set) or Docker `mongo:7` (rs); svforb mocked with `nock` against contract fixtures | `npm run lint && npm run build && npm test && npm run test:savers` |
| Saveful-Business | **Add** Jest + `jest-expo` + `@testing-library/react-native` (none today) for pure logic, stores, form validation, formatters; `tsc --noEmit` | `npm run typecheck && npm test` |
| saveful-app | Existing `tsx --test` (node:test) for logic; add RTK Query endpoint tests with a mocked fetch | `npx tsc --noEmit && npm test` |
| Saveful-enterPrise | **Add** Vitest (+ jsdom, Testing Library) for lib/ logic, CSV builders, filter parsing | `npm run lint && npm run build && npm test` |
| saveful-india-web | Existing `node:test` via `tsx --test lib/__tests__`; add a `test` script | `npm run lint && npm test && npm run build` |

## 3. svforb local test environment (Docker + PostgreSQL)
`docker-compose.yml` (milestone S0 changes it):
```yaml
services:
  postgres:      { image: postgis/postgis:17-3.5, ports: ["5432:5432"], env: POSTGRES_PASSWORD=postgres, POSTGRES_DB=app_db }
  postgres-test: { image: postgis/postgis:17-3.5, ports: ["5433:5432"], tmpfs: /var/lib/postgresql/data, POSTGRES_DB=svforb_test }
  redis:         { image: redis:7, ports: ["6379:6379"] }
  stripe-cli:    { image: stripe/stripe-cli, profiles: ["stripe"], command: listen --forward-to host.docker.internal:3000/api/v1/payments/webhook/stripe }
```
- `.env.test` (committed **without secrets**): `DATABASE_URL=postgresql://postgres:postgres@localhost:5433/svforb_test`,
  `REDIS_URL=redis://localhost:6379/5`, `PAYMENTS_PROVIDER=fake`, `INTERNAL_HMAC_KEYS={"SV1_2026A":{"client":"SV1","secret":"test-secret-do-not-use-in-prod"}}`
  (same secret as `hmac.json`).
- `npm run test:db:reset` = `dotenv -e .env.test -- prisma migrate reset --force` (Prisma 7: no auto-seed, no `--skip-seed`) — **refuses to run**
  unless `DATABASE_URL` host is `localhost`/`127.0.0.1` and db name ends with `_test` (guard script).
- Integration tests (`*.int-spec.ts`) use the real DB; each test file truncates Savers tables in `beforeEach`.
- `FakePaymentProvider` implements `PaymentProvider` deterministically (fee = 1.75% + 30c, configurable failures)
  so payouts, refunds and reversals are testable without Stripe. A small **Stripe test-mode smoke suite**
  (`test/savers/stripe.smoke.ts`, opt-in via `STRIPE_TEST_SECRET_KEY`) covers real PaymentIntent → webhook →
  transfer once per release.
- Seed for manual testing: `npm run savers:dev-fixtures` (local DB only) creates an AU market, a business
  with 2 sites, products, live listings, and **simulated consumer orders** via the internal API with test HMAC —
  so the business app (milestone order: before sv1 work) can test Collections, code verify, handover, B16 and
  insights without the consumer app.

## 4. Mandatory scenario tests (svforb `test/savers/*.e2e-spec.ts`)
| # | Scenario | Proves |
|---|---|---|
| E1 | 20 parallel checkouts for a listing with 5 units | Never oversells; 5 succeed, 15 get `SAVERS_INSUFFICIENT_STOCK` (R-INV-05) |
| E2 | Reservation expires unpaid | Stock released; PaymentIntent cancelled; order PAYMENT_FAILED |
| E3 | Duplicate webhook `payment_intent.succeeded` ×3 | One PAID transition, one code, one outbox `order.paid` |
| E4 | 10 parallel redeem calls (swipe + retailer handover) | Exactly one COLLECTED, one payout row, others get actual state (R-COL-05/09) |
| E5 | Redeem before window / after no-show | `SAVERS_NOT_IN_WINDOW` / `SAVERS_NO_SHOW_FINAL` |
| E6 | Code: wrong site, 6 bad attempts, used code, cancelled order | Distinct codes; lock after 5 (R-COL-03) |
| E7 | Consumer cancel at cutoff −1 s and +1 s | Full refund vs `SAVERS_CANCEL_TOO_LATE` (R-ORD-20) |
| E8 | No-show job + sweep both run | One NO_SHOW, payout once (R-ORD-30) |
| E9 | Store closure with 3 paid orders | 3 refunds, fees charged to business, listings paused (R-CLS-01) |
| E10 | Partial refund after payout | Correct reversal amount, donation recomputed (R-PAY-03) |
| E11 | Price change while a checkout is reserved | Reserved order keeps old price; qty floor enforced (R-LST-30) |
| E12 | Gift: create → accept → recipient swipes → purchaser notified; declined; expired; reassigned | R-GFT-01..08 |
| E13 | Nominee revoke then old link used | `SAVERS_INVITE_INVALID` |
| E14 | Market commission change effective tomorrow | Today's orders keep snapshot (R-MKT-02) |
| E15 | Relist + donate remaining after no-show | Outcomes counted once (R-MFC-02, R-LST-22) |
| E16 | Insights cohort maths on fixture data | Exact B17–B21 numbers from the brief's illustrative dashboard (100 listed, 80 sold, 40/40, 60 buyers 40% repeat) |
| E17 | Internal API: bad signature, stale timestamp, replayed nonce | 401 `INTERNAL_AUTH_INVALID` |
| E18 | Outbox: sv1 down for 10 min | Events retried and delivered once sv1 returns; ordering tolerated |
| E19 | Site switched Savers OFF with live listings + paid orders | Listings hidden; orders intact (R-MOD-04) |
| E20 | Recall batch L2391 (business and admin) | Listings removed, purchasers' event emitted (R-ORD-36) |
| E21 | Staff handover (RETAILER_CODE) → consumer acknowledges later from My Orders | Payout not delayed; `receipt_acknowledged` event once; My Kitchen added once, only after acknowledgement (R-COL-04) |
| E22 | Listing sells out, a reservation expires | `savers.listing.restocked` emitted once; socket `listing.updated` |

## 5. Cross-repo contract tests
- `contracts/fixtures/**` (master; synced to each repo's `docs/savers/contracts/fixtures/`): canonical request/response/event examples for every endpoint in
  CONTRACT §C, §D, §F. svforb tests assert its responses **match** the fixtures' shape (zod schemas generated in
  `src/modules/internal-api/contract/`); sv1 tests use the **same fixtures** as nock replies; saveful-app and
  india-web tests parse the fixtures with their TS types. A field rename breaks all four test suites.
- Contract check script in svforb (like `consolidated.contract.check.ts`) validates every DTO against the
  fixtures with the production `ValidationPipe` options.

## 6. Manual QA walk (before release)
`QA.md` in each repo lists the screen-by-screen checklist (B00–B24, C01–C15, D01–D07, D04) with the brief's
scenarios: Mia (bakery bag, Apple Pay, swipe), Tom (flatmate collects), Ana (gift to daughter), store can't
supply, customer cancels, no-show, problem with the food; Local bakery, Supermarket (use-by), Café group (8 sites,
head office, D03, CSV).

## 7. Production safety
- Feature flag `SAVERS_ENABLED` (svforb, sv1) and app remote config `savers` redesign area; when off, routes
  return 404 and UI hides entry points.
- Observability: structured logs with `orderId`/`reference` on every money/redemption path; alerts on outbox
  DEAD, payout FAILED, reconciliation mismatch, webhook signature failures, reservation sweep lag > 2 min.
- Migrations are **additive**; each milestone's DEPLOYMENT note lists migration names and rollback SQL.
