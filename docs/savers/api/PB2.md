# API handoff: PB2 — Saveful admin APIs for Savers (D05 markets, businesses, listings, orders, issues, flags)

**Backend:** svforb · **Built by:** Basir · **Date:** 2026-12-14 · **Gate:** tsc 0 · lint 0 errors · build ok · unit 822 · int 157 · e2e 245 · migrations:check 23 additive · drift empty · contract ok (commit d6d9548)
**Unblocks:** Saveful-enterPrise portal admin (PF3 businesses/listings, PF4 orders + outbox replay, PF5 issues/flags,
D05 market settings) · **Swagger tag:** `Savers admin` (plus `Savers admin: outbox`, `Savers admin: recalls` from S6/S11)
**Fixtures:** `contracts/fixtures/admin/overview.json`, `business-suspend.json`, `listing-remove.json`, `market.json`,
`market-settings.json`, `order-detail.json`, `issue-propose.json`

Field-by-field rules: CONTRACT §E "PB2 details". Test data to copy: `test/savers/pb2-admin.e2e-spec.ts`.

**Who:** platform admins only (`platformRole: PLATFORM_ADMIN` in the JWT) → otherwise 403; no token 401;
`SAVERS_ENABLED=false` → 404.

**Every write** takes `reason` (3–500 characters; flags take `note`). Missing/short/long → **400
`SAVERS_REASON_REQUIRED`**: show "Add a reason (at least 3 characters)". Each write is audited (Audit log, area SAVERS).

| Screen | Route | Notes |
|---|---|---|
| Admin home | `GET /admin/savers/overview?from&to&market` | money per currency; `attention` counts link to the lists below |
| Businesses | `GET /admin/savers/businesses?status=&q=&page` | `status=SUSPENDED` for suspended |
| | `POST …/businesses/:orgId/suspend` · `unsuspend` `{ reason }` | returns the row + `listingsChanged`; confirm dialog: "Pauses all listings; paid orders stay collectable" |
| Listings | `GET /admin/savers/listings?q=&status=&orgId=` | `q` = name, business or listing id |
| | `POST …/listings/:id/remove` `{ reason, businessCaused? }` | `{ listing, cancelledOrders }`; 409 already ended |
| D05 Markets | `GET /admin/savers/markets` · `GET …/markets/:code` | `current`, `scheduled[]`, `preview` (the $10 example) |
| | `POST …/markets/:code/settings` `{ effectiveFrom: "YYYY-MM-DD", …changed settings, reason }` | 201 `{ version, status, preview }`; date must be tomorrow or later in the market timezone |
| | `GET …/markets/:code/history` | "Change history": who, when, why, `changes {field: {from, to}}` |
| Orders (PF4) | `GET /admin/savers/orders?q=SV-7Q2K9M` (or `#7Q2K`) | |
| | `GET …/orders/:id` | `timeline[]`, `refunds[]`, `outbox[]` (Replay button = `POST /admin/savers/outbox/:id/replay` when `status: DEAD`) |
| | `POST …/orders/:id/cancel` `{ reason, businessCaused? }` | full refund; 409 if not awaiting collection |
| | `POST …/orders/:id/refund` `{ amountMinor, businessCaused, reason }` + `Idempotency-Key` | 400 `SAVERS_REFUND_EXCEEDS_REMAINING` (show the order's `grossMinor − refundedMinor`) |
| Issues (PF5) | `GET /admin/savers/issues?status=` | `refundableMinor` for the input's max |
| | `POST …/issues/:id/propose` `{ refundMinor, reason }` | business sees it in B24 |
| | `POST …/issues/:id/resolve` `{ resolution: "REFUND"\|"NO_REFUND", refundMinor?, businessCaused, reason }` | customer told through sv1; 409 when resolved |
| Flags (PF5) | `GET /admin/savers/flags?status=OPEN` · `POST …/flags/:id/review` `{ note }` | `consumerRef` only (look the person up in sv1 admin) |

D05 preview note: with the AU launch settings (20% commission, 10% donation, example fee 1.75% + 30c) a $10 order
shows **$7.62 business / $1.90 Saveful / $0.19 donation** (the example fee is 48c). The deck's $7.60 assumed a 50c fee.
