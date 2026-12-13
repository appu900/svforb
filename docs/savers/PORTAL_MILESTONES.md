<!-- Synced copy of ~/Documents/saveful/savers-milestones/milestones/3-saveful-enterprise.md. Edit the master, then run scripts/sync-docs.sh. -->

# Saveful-enterPrise portal: Saveful Savers milestones (backend + frontend, one engineer)

**Owner:** one portal engineer builds **both** halves of every portal feature:
- **Backend:** the portal's endpoints inside `svforb` (`~/Documents/saveful/svforb`, NestJS 11, Prisma 7, PostgreSQL/
  PostGIS, BullMQ): milestones **PB0–PB3**.
- **Frontend:** the portal UI in `Saveful-enterPrise` (`~/Documents/saveful/Saveful-enterPrise`, Next.js 16.3.1 App
  Router, React 19, Tailwind v4, recharts, xlsx, jspdf, zustand; talks to svforb through `lib/api.ts` `apiFetch`):
  milestones **PF0–PF6**.

This works like saveful-india-web: the same person ships the API and the screen, so no portal feature waits on
someone else. **This file is the complete spec for both halves**; you do not need `1-svforb.md` to build a PB task.
It is synced as `docs/savers/MILESTONES.md` in Saveful-enterPrise and as `docs/savers/PORTAL_MILESTONES.md` in svforb.
`docs/savers/SVFORB_MILESTONES.md` (in this repo) is only for checking whether Basir's foundations are done.

**Shared foundations come from Basir (svforb S0–S15).** The portal engineer *uses* them and never rewrites them:

| You use | Built in | What it gives you |
|---|---|---|
| Local Docker DB, `.env.test`, `test/utils/db.ts` (`truncateSavers()`, factories), `SaversEnabledGuard` | S0 | test harness + flag |
| `Market` / `MarketSettingVersion`, `allocate()` fee engine, `OrgFeeOverride` + `resolveCommissionBps()` | S1 | D05 data, the $10 example, commission override |
| `ProductModuleDef`/`OrgModule`/`SiteModule`/`ModulePrice` (`ModulePriceKey`), `ModuleAccessService`, pure `previewMonthlyFee()`, `ModuleSwitchService.apply()` (audit + SAVERS-off → PAUSED hook) | S2 | D06/D07 data, fee maths, switch writes |
| `Product`, taxonomy, `ProductsService` create validation, `ProductImportJob` table | S3, S14c | product CSV import rows + job state |
| `SaversListing`, `ListingsService.pause/resume` (S5) + `remove` (S9) (`PauseReason`), `SaversOrder`, `OrderEvent`, `RefundService.refund()`, `OrderCancellationService.cancel()`, ledger | S5, S7, S9 | admin listing/order actions |
| `SupportIssue` (`proposedRefundMinor`), `ConsumerFlag` (`reviewNote`), `SaversActivation.saversSuspendedAt`, `OutboxService.add()`, admin outbox replay route (S6), admin + business recalls (`RecallService`, S11) | S4, S6, S8, S11 | admin issues/flags/suspend; replay + recall UI in PF4 |
| `InsightsQuery` with **all** filters (`state`, `sort`, `prior`, platform scope), `insights.definitions.ts`, `csvExport()` helper, B17–B23 endpoints | S12 | D-tab data layer (you never edit it) |
| `AuditLog` with `AuditArea` (`SAVERS`, `COMMERCIAL_SETTINGS`, `MODULES`), `PlatformAdminGuard`, `@RequiresModule` | existing + S0/S2 | guards and audit |

If a foundation you need is not ticked ✅ in `SVFORB_MILESTONES.md`, build the frontend against MSW mocks of the
CONTRACT shape and tell Basir. **Do not** add the missing foundation yourself. If a foundation service lacks
something you need (for example a method or a filter), ask Basir. Do not fork it.

Read before any milestone: `docs/savers/BASE_PROMPT.md`, `SPEC.md` (§11 modules, §12 reporting, §13 admin),
`CONTRACT.md` (§A conventions, §B.2, §B.7, §B.8, §E, §I), `ARCHITECTURE.md` §2 (svforb module layout), `TESTING.md`
(§2 svforb layers, §4 portal), `DESIGN.md`. Screens: `docs/savers/design/desktop/{png,code}/D01–D07`.

---

## Working rules: backend (svforb)
- Read svforb's own `AGENTS.md` first. Code goes in `src/modules/savers/insights/` (PB1), `src/modules/savers/admin/`
  (PB2) and `src/modules/savers/modules-admin/` (PB3), following the existing feature pattern (`consolidated`,
  `make-food-count`): controller → service → Prisma, DTOs with `class-validator`, `@NoCache()` on writes,
  `SaversEnabledGuard` on every controller.
- **Never** run `prisma migrate`, seeds or scripts against anything except local Docker / the test DB (`.env` may point
  at production). Never print `.env` values. PB tasks need **no migrations**: every table and column they use is
  created by Basir's foundations (see the table above). If something is still missing, ask Basir; migrations stay with him.
- Money is integer minor units; times are stored UTC and computed in the site timezone; per-currency totals are never summed.
- Admin responses carry `consumerRef` only, never consumer name, email or phone (svforb doesn't hold them).
- Every write: a role guard, `reason` where CONTRACT says so, and an `AuditLog` row with before/after, in the
  **same transaction** as the change.
- Business actions reuse the foundation services (`RefundService`, `OrderCancellationService`, `ListingsService`,
  `ModuleSwitchService`, `OutboxService`).
  Never write order or listing tables directly.
- svforb gate before saying a PB task is done:
  ```bash
  docker compose up -d postgres-test redis
  npx tsc --noEmit && npm run lint        # lint runs eslint --fix: review its diff
  npm test && npm run test:savers:int     # unit + integration against the local test DB
  ```
  Each PB task adds an `*.int-spec.ts` (supertest through the real guards) plus unit specs for pure helpers.
- After a PB milestone passes, run `npm run savers:contract:write` (S6) so the portal fixtures match the real responses.

## Working rules: frontend (Saveful-enterPrise)
- The repo's `AGENTS.md` says this Next.js has breaking changes: read `node_modules/next/dist/docs/` before using
  any routing or data API.
- Copy verbatim from the D-screen HTML. Portal green stays **`#2D5F4F`** (live value; the design's `#2C5545` is
  not used). Savers blue only for the Savers menu icon, tabs, section markers and Savers figures (DESIGN §1).
- Reuse the existing kit: `components/business/kit.tsx` (`UnderlineTabs`, `KpiPanel`), AdminChrome
  (`AdminPage`, `AdminFiltersBar`, `TablePager`, `StatusPill`), `BusinessInsightsView.tsx` as the layout template.
- No client-side business sums: every figure, total and status comes from svforb.
- Do not extend the admin localStorage overlays in `lib/admin.ts` (`saveful_admin_org_overlay`, etc.). Savers
  admin screens read real APIs only.
- Never point `NEXT_PUBLIC_API_BASE_URL` at production while testing writes. For local end-to-end, run svforb on
  `localhost:3000` against local Docker and set the portal's API base to `http://localhost:3000/api/v1`.
- Frontend gate: `npm run check` (lint + typecheck + vitest, after PF0) and `npm run build`.
- Never commit, push or branch unless asked.

## Order of work
Build each feature **API first, then screen**. Recommended sequence (each line can start once its "Needs" are ✅):

1. **PB0 + PF0**: start immediately (setup + foundation; PF0 uses MSW only).
2. **PB3 → PF3 → PF5**: after Basir's S2 (modules: smallest, proves the full loop).
3. **PB1 → PF1**: after Basir's S8, S11, S12 (the insights layer, payouts, outcomes, issues).
4. **PF2**: after Basir's S4, S5, S8, S9, S11, S14 (business endpoints already exist; frontend only). The product CSV
   import UI needs PB1 task 6.
5. **PB2 → PF4**: after Basir's S1, S5, S9, S11, S12.
6. **PF6**: last, together with Basir's S15.

## Build order and status

| # | Milestone | Repo | Screens | Needs | Status |
|---|---|---|---|---|---|
| PB0 | Backend onboarding: local svforb, test harness, code map | svforb | — | S0 | ☐ |
| PB1 | Portal backend: D-tab endpoints, CSV exports, product CSV import | svforb | D01–D03 | S3, S8, S11, S12, S14c | ☐ |
| PB2 | Portal backend: admin Savers APIs + market settings (D05) | svforb | D05, admin tabs | S1, S4, S5, S9, S11, S12 | ☐ |
| PB3 | Portal backend: modules & enterprise prices (D06, D07) | svforb | D06, D07 | S2 | ☐ |
| PF0 | Portal foundation: tests, tokens, Savers API layer, sidebar NEW badge, design refs | portal | — | — | ☐ |
| PF1 | Business/Enterprise Savers dashboard: six tabs + exports | portal | D01, D02, D03 | PB1 | ☐ |
| PF2 | Browser workflows: full retailer parity on desktop (brief §4.3) | portal | B-flows on web | S4, S5, S8, S9, S11, S14, PB1 task 6 | ☐ |
| PF3 | Sites & modules (enterprise admin) | portal | D07 | PB3 | ☐ |
| PF4 | Platform admin: Saveful Savers menu (7 tabs) | portal | D05 + admin tabs | PB2 | ☐ |
| PF5 | Platform admin: org Plan & modules tab | portal | D06 | PB3 | ☐ |
| PF6 | QA, accessibility, release | both | all | S15 | ☐ |

Tick ☐ → ✅ with a one-line note in the **master** file, then run `scripts/sync-docs.sh`. The matching svforb tasks
are tagged `[P → PBn]` in `1-svforb.md`. Basir skips them, so tick them here only.

---

## PB0: Backend onboarding (svforb)
No feature code. Goal: the portal engineer can run and test svforb locally before touching it.
1. Open `svforb` (`node_modules` is not installed): `npm ci`, `docker compose up -d postgres-test redis`, `npm run test:db:reset`, then the full
   svforb gate (above). All green on a clean checkout.
2. Run `npm run savers:dev-fixtures` against local Docker and start svforb (`npm run start:dev`); log in to the portal
   at `localhost` against it with a fixture ORG_ADMIN, enterprise SUPER_ADMIN and PLATFORM_ADMIN.
3. Write a short code map in the PB0 report: where `InsightsQuery`, `previewMonthlyFee`, `allocate`, `RefundService`,
   `AuditLog` writer, `PlatformAdminGuard` and `test/utils/db.ts` live (file:line).
Accept when the gate is green locally and the three fixture users can load the existing portal pages against local svforb.

## PB1: D-tab endpoints, exports, product import (svforb)
CONTRACT B.7 (+ B.2 import); SPEC §12 R-RPT-01..11. Code: `src/modules/savers/insights/portal/` (endpoints) and
`src/modules/savers/products/import/`. Basir's S12 builds the `InsightsQuery` layer, the definitions and B17–B23. You add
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

## PB2: Admin Savers APIs + market settings (svforb)
**Sessions:** PB2a tasks 1–3 (write rules, overview, businesses, listings) · PB2b task 4 (markets) · PB2c tasks 5–6 (orders, issues, flags).
CONTRACT §E (all routes except modules/prices, which are PB3, `POST /admin/savers/recalls`, which is Basir's S11, and
`POST /admin/savers/outbox/:id/replay`, which is Basir's S6);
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

## PB3: Modules & enterprise prices (svforb)
CONTRACT B.8 + §E (`/admin/organisations/:orgId/modules|prices|monthly-fee-preview`); SPEC R-MOD-01..05. Code:
`src/modules/savers/modules-admin/`. Basir's S2 provides the tables, `ModuleAccessService`, the pure
`previewMonthlyFee()` and the SAVERS-off hook. You add the HTTP layer and price writes.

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

---

## PF0: Portal foundation
0. **Baseline:** `npm ci` (no `node_modules` yet), then `npm run lint`, `npx tsc --noEmit`, `npm run build`; record results first.
1. **Tests**: add `vitest`, `@vitejs/plugin-react`, `@testing-library/react`, `@testing-library/jest-dom`, `jsdom`,
   `msw` (API mocks). `vitest.config.ts` with `@/` alias. Scripts `"test": "vitest run"`, `"typecheck": "tsc --noEmit"`,
   `"check": "npm run lint && npm run typecheck && npm test"`. One smoke test.
2. **Tokens**: add DESIGN §2 Savers tokens to `app/globals.css` `@theme inline` **and** `tailwind.config.ts`
   (they mirror) and `lib/ui/palette.ts`. Do not touch existing tokens.
3. **API layer**: `lib/saversApi.ts` (typed functions for CONTRACT §B/§E via `apiFetch`; reuse `ApiError.code`),
   `lib/saversTypes.ts` (types copied from CONTRACT; error code union), `lib/saversFormat.ts` (`formatMoney(minor,
   currency)`, `formatInZone(iso, tz)` via `Intl`), `lib/saversCsv.ts` (download helper for `*.csv` endpoints with
   the bearer token; filename from `Content-Disposition`), `lib/saversExcel.ts` (xlsx from table rows).
4. **Sidebar NEW badge**: add optional `badge?: "NEW"` to `SidebarLink` (`types/sidebar.ts`) and render it in the
   sidebar component (small pill, Savers blue). Add **"Saveful Savers"** (`NEW`) to:
   `config/businessSidebar.tsx` (after Listings; hidden for `farm_business`), enterprise links in
   `config/sidebar.tsx` (after Listings/Connections position per D01), site workspace links (`/site/savers`), and
   admin links (`/admin/savers`, after Connections). Show only when `NEXT_PUBLIC_SAVERS_ENABLED === "1"`.
   "Sell More" menu is **not** added (later milestone).
5. **Design refs**: `docs/savers/design/desktop/` (PNG + HTML) — reference only, not imported.
Accept when `npm run check` passes and the sidebar renders the badge only with the flag on (test).

## PF1: Savers dashboard: six tabs (D01, D02, D03)
Routes: `app/business/savers/[tab]/page.tsx`, `app/savers/[tab]/page.tsx` (enterprise top-level), `app/site/savers/[tab]`
(site workspace, own site only). Tabs via `UnderlineTabs`: **Overview · Sales & payouts · Sites · Listings ·
Customers · Food donated** (Sites tab hidden for single-site orgs). Shared `SaversFilters` (Period: Today / 7 / 30 /
90 days / custom; Site; State/territory; **Group, Cluster, Territory** for enterprise orgs (R-RPT-14, reuse the
options and labels of `components/network/FilterBar.tsx` / `useNetworkFilters`); Category; Listing type; Status on
payments; Sort on sites) synced to the URL query string so links are shareable.
- **Overview (D01)**: 6 KPI panels (Gross sales + delta, Net earnings, Units sold of listed, Collected % with
  no-shows/cancelled, Unique buyers + repeat %, Food saved + donated after), Sales by week bar chart (recharts, bars
  `savers-ribbon`), Food by outcome, Sell-through by category, Top sellers table, Needs attention list (each row links
  to the relevant tab/workflow). Header buttons **Export CSV**, **List food** (→ PF2).
- **Sales & payouts (D02)**: totals strip (gross, processing fees, commission with %, refunds, net), green donation
  banner (copy verbatim with recipient + amount), payments table (Date, Site, Order, Food, Gross, Fees, Commission, Net,
  Status pill) paginated with `TablePager`; row click opens a breakdown drawer.
- **Sites (D03)**: summary text built from `summary` fields + the static tip copy from the screen; Sales by site chart;
  By site table with All sites total row; **Download Excel**.
- **Listings / Customers / Food donated**: tables from `/savers/listings`, `/savers/insights/customers`,
  `/savers/insights/donations` (customer data aggregate only).
- **Statements** (on Sales & payouts): monthly list from `GET /savers/statements` (CONTRACT B.11) with a CSV download per row.
- Every tab: loading skeleton, empty state, error with retry, `SAVERS_NOT_ACTIVATED` → activation CTA (PF2),
  `SAVERS_MODULE_OFF` → explanation.
Accept when MSW tests per tab render the E16 fixture exactly; filters update the URL and refetch; Group/Cluster/
Territory selects show only for enterprise orgs and send the ids; single-site hides
Sites; Excel file has the same rows as the table; CSV button calls the right endpoint with filters.

## PF2: Browser workflows (retailer on desktop)
Brief §4.3: **every** retailer listing and management function also works in the browser. Same APIs as the app
(CONTRACT B.1–B.6, B.9, B.10, B.3 recurring/bulk/site settings). There are **no desktop designs** for these: use the
mobile B-screen copy verbatim from `docs/savers/design/business-app/code/` (HTML, synced here for copy) and the
portal's existing listing/collection page layouts.
**Sessions:** PF2a items 1–3 · PF2b items 4–6 · PF2c items 7–9.
1. Activation checklist (`/business/savers/activation`): payout link `target: "PORTAL"`; Stripe returns to this page
   with `?result=RETURN|REFRESH` → refetch / new link. **Backup card** section (`#backup-card`, CONTRACT B.10): Stripe
   Elements (`@stripe/stripe-js` + `@stripe/react-stripe-js`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`) confirms the
   SetupIntent; the business app links here.
2. List food: 3-step form (Food details · Price & collection · Confirm) with estimate panels; bulk list from My
   Products; product CSV import with error table (PB1).
3. My listings (tabs, manage, pause/resume, withdraw, duplicate, close for today with preview); My Products
   edit/archive, including head-office shared (ORG scope) products for ORG_ADMIN/SUPER_ADMIN (brief §8.3).
4. Collections board for a site + date (awaiting / just collected / after window), **preparation summary** (B12),
   verify 6-digit code → handover, **allow late collection** (15/30/60 min); polling every 15 s (no socket in the
   portal for v1).
5. Customer issues (reply, accept refund) and remaining food (relist / donate / no longer available).
6. Recalls (SITE_ADMIN+): batch number, reason, instructions → `POST /savers/recalls`; result list.
7. Recurring rules (create/edit/pause) and site defaults (windows, instructions).
8. Notification preferences (per type PUSH/EMAIL/BOTH/OFF).
9. Bulk list from My Products with per-row errors.
View-only roles see everything read-only. Accept when MSW tests cover each write's error codes (the same lists as
BA3–BA6 and BA9) and the view-only state, and the backup card form confirms a test SetupIntent (manual, Stripe test mode).

## PF3: Sites & modules (D07, enterprise SUPER_ADMIN)
Route `/settings/modules` (enterprise) linked from Sites. Monthly fee card, module summary cards, Sell More info
(read-only, "On/Off" as returned), Modules by site table with switches (org-wide toggles per module), info banner
verbatim, **Save changes** → `PUT /savers/modules` → recalculated preview; Download Excel. Prices are read-only.
Accept when tests cover switching Savers off showing the warning, save sending only changed switches, and
view-only hiding switches.

## PF4: Platform admin: Saveful Savers menu
Route `/admin/savers/[tab]`: **Marketplace · Businesses · Listings · Orders · Refunds & issues · Commercial settings ·
Market settings** (SPEC §13).
**Sessions:** PF4a Marketplace + Businesses + Listings · PF4b Orders + Refunds & issues (+ recall) · PF4c Commercial
settings + Market settings.
- Orders detail shows outbox delivery state; a **Replay** button (reason modal) on DEAD events calls
  `POST /admin/savers/outbox/:id/replay` (built by Basir in S6).
- **Issue a recall** (Refunds & issues tab): product, batch, reason, instructions, reason → `POST /admin/savers/recalls`.
- Marketplace KPIs (`/admin/savers/overview`); Businesses queue with suspend/unsuspend (reason modal); Listings search
  + remove (reason); Orders search by reference → detail with timeline, cancel, refund (amount, business-caused toggle,
  reason); Refunds & issues triage (propose, resolve) + flags review.
- **Commercial settings (D05)**: markets table, market editor (commission %, donation toggle, donated share,
  recipient, applies from, reason required), live example line from the preview, change history table linking to
  Platform Audit Log.
- Market settings (no design: reuse the D05 editor layout): one form per group from SPEC §3: **Timers**
  (cancellation cutoff, no-show grace, reservation TTL, issue window), **Limits** (purchase limits, max per customer,
  min discounts, min order), **Flags** (thresholds, window), **Allergens** (label list), **Date rules**, **Fee
  estimate**. `effectiveFrom` + reason required, same endpoint as D05.
Every write needs a reason (button disabled until filled). Accept when tests cover reason enforcement, D05 example
text, and that no consumer PII is rendered (only `consumerRef`).

## PF5: Platform admin: org Plan & modules (D06)
Add `{ id: "modules", label: "Plan & modules" }` to `ORG_DETAIL_TABS` (`lib/admin.ts:288`) and its panel: enterprise
prices (Connect, MFC, both, Savers commission override vs market rate, applies from), monthly fee breakdown lines,
Sell More agreement (monthly fee, credited against commission, commission %, onboarding fee: PB3 `sellMoreAgreement`), modules by site switches with a **Billing code** field per site (S16 `PUT /admin/sites/:siteId/billing-code`, reason required; also on the admin site form), billing model (`PLAN`/`MODULES`) with a "Move to module billing" action (S16 admin switch, reason) and past-due status, Cancel / Save changes with reason. `AdminPlans`
(`AdminNavPages.tsx`) stays read-only. Accept when the D06 fixture renders `$882` and "now $1,032" from the API.

## PF6: QA & release
- `docs/savers/QA.md` portal section walked on Chrome + Safari at 1280 and 1440 widths; keyboard navigation of tabs,
  tables and modals; focus trap in drawers; status pills have text, not colour only.
- `npm run build` clean; flag `NEXT_PUBLIC_SAVERS_ENABLED` documented in DEPLOYMENT; svforb `PORTAL_ORIGIN` set.
