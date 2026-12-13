# API handoff: PB1 — Portal endpoints: D-tab data, exports, product CSV import

**Backend:** svforb · **Built by:** Basir · **Date:** 2026-12-14 · **Gate:** tsc ✓ · lint 0 errors ✓ · build ✓ · unit 822 ✓ · int 157 ✓ · e2e 238 ✓ · migrations:check (23 additive, none new) ✓ · drift empty ✓ · contract fixtures ✓
**Unblocks:** Saveful-enterPrise portal PF1 (D01 overview, D02 payments, D03 sites, exports) and PF2 (product import);
the Saveful-Business app can use `prior=true` and the exports too · **Swagger tags:** `Savers insights (portal)`,
`Savers insights` (`prior`), `Savers products` (`import`)
**Fixtures:** `contracts/fixtures/business/insights-outcomes.json`, `insights-needs-attention.json`,
`insights-sites.json`, `insights-overview-prior.json`, `products-import.json`, `products-import-status.json`

Field-by-field rules: CONTRACT B.7 "PB1 details" and B.2 (import). Every number comes from the same query layer as the
app's B17–B23, so the portal and the app can never show different figures.

## Run it locally
```bash
cd ~/Documents/saveful/svforb
docker compose up -d postgres-test redis && npm run savers:dev-fixtures && npm run start:dev
# Swagger: http://localhost:3000/api/docs
```
Test data to copy: `test/savers/pb1-portal.e2e-spec.ts` (E16 dashboard, sites, needs attention, exports, import).

**Who (every route):** SITE_ADMIN and above for their sites; head office and the view-only ENTERPRISE_ADMIN for their
reach; STAFF → 403; a site out of reach or another organisation's group/cluster/territory → 404
`SAVERS_FORBIDDEN_SITE`; `groupId`/`clusterId`/`territoryId` on a non-enterprise org → 400
`SAVERS_ENTERPRISE_ONLY`; `SAVERS_ENABLED=false` → 404. Import: not view-only (403 `SAVERS_VIEW_ONLY`).

**Common query** (all D-tab routes): `siteId=all|<id>`, `from`, `to` (local dates, ≤ 366 days; default this month),
`state`, `categoryKey`, `kind=BAG|ITEM|ALL`, `groupId`, `clusterId`, `territoryId`, `prior=true`; `status=` (payments),
`sort=` (sites).

---

## D01 overview
- `GET /savers/insights/overview?prior=true` → B17 object + `prior` (same object for the previous equal-length
  period). Show "+$2,460 vs prior 30 days" as `salesMinor − prior.salesMinor`.
- `GET /savers/insights/outcomes` → `{ soldToCustomersKg, soldToBusinessesKg, donatedKg, mfcRecordedKg }` (+ `prior`).
  Labels: Sold to customers / Sold to businesses / Donated (Connect) / Recorded (MFC).
- `GET /savers/insights/needs-attention` → `{ awaitingCollectionNow, listingsEndingWithStock, leftoverNotDonated,
  failedPayouts, issuesToReply }` — counts as of now (period ignored). Suggested links: orders today, live listings,
  B16 remaining food, D02 filtered `status=FAILED`, issues list.
- `GET /savers/insights/customers?prior=true`, `GET /savers/insights/donations?prior=true` (prior = `{ totalKg,
  completedCount }`).

## D02 payments
- `GET /savers/payments?prior=true` → B22 + `prior: { netEarningsMinor, totals, donatedBySavefulMinor }`.
- `GET /savers/payments/export.csv?from&to&status=` → every row of the period.

## D03 sites (multi-site organisations only)
`GET /savers/insights/sites?sort=SALES|SELL_THROUGH|FOOD_SAVED&prior=true` →
```json
{ "rows": [{ "siteId": 12, "siteName": "Melbourne", "state": "VIC", "groupName": "North", "clusterName": null,
    "territoryName": "Victoria", "salesMinor": 48000, "unitsSold": 80, "sellThroughPct": 80, "collectedPct": 94,
    "foodSavedKg": 20, "donatedKg": 14, "netEarningsMinor": 36800 }],
  "summary": { "sitesSold": 1, "sitesDonated": 1, "topSite": { "name": "Melbourne", "salesMinor": 48000 },
    "lowestSellThroughSite": { "name": "Melbourne", "sellThroughPct": 80 } } }
```
One-site organisation → **403 `SAVERS_MULTI_SITE_ONLY`**: hide the Sites tab. Σ rows = overview totals. "Download
Excel" is built in the browser from this JSON.

## Exports
`GET /savers/insights/{overview|outcomes|sites|customers|donations|listings}/export.csv` and
`GET /savers/payments/export.csv`, same query as the JSON. Download with the bearer token (fetch → blob), filename
from `Content-Disposition` (`saveful-savers-<section>-<from>-<to>.csv`). UTF-8 with BOM (Excel-safe), first line is a
`#` comment listing the filters. Customers export of < 5 buyers only has `uniqueBuyers` (privacy, R-RPT-10). Unknown
section → 404. ≤ 50,000 rows.

## Product CSV import (PF2)
`POST /savers/products/import` — multipart: `file` (CSV), `siteId` (for SITE rows); header `Idempotency-Key: <uuid>`
(recommended: one per chosen file, so a double click makes one job) → **202** `{ "jobId": "ck…" }`.
Columns (template to offer for download):
```
kind,name,description,category,foodType,referencePrice,saverPrice,netWeightKg,storage,allergens,dietary,sku,gtin,scope
BAG,Bakery Bag,"Today's bread, rolls and pastries",BAKERY,MIXED,24.00,8.00,1.5,AMBIENT,GLUTEN;EGG,VEGETARIAN,BB-1,,
ITEM,Chicken Sandwich,Chicken and salad on sourdough,SANDWICHES_WRAPS,READY_TO_EAT,12,4.50,0.25,CHILLED,GLUTEN,,SW-1,9300000000007,ORG
```
| HTTP | code | When | Screen |
|---|---|---|---|
| 400 | — | no file, not UTF-8, wrong/missing columns, no rows, > 2,000 rows, `siteId` missing for SITE rows | show `message` |
| 403 | `SAVERS_VIEW_ONLY` / — | view-only / staff, or ORG rows by a site admin | hide import |
| 404 | `SAVERS_FORBIDDEN_SITE` | `siteId` out of reach | |
| 409 | `SAVERS_IDEMPOTENCY_CONFLICT` | same key, different file | new key |
| 413 | — | file > 2 MB | "File too large (max 2 MB)" |

`GET /savers/products/import/:jobId` → `{ jobId, status: QUEUED|RUNNING|COMPLETED|FAILED, rowsTotal, rowsOk,
rowsFailed, errors: [{ row, field, code }], createdAt, finishedAt }`. Poll every 2 s until COMPLETED or FAILED; show
`rowsOk` created and a table of errors (`row` = line in the file, header = 1; `field` = column; `code` = `REQUIRED`,
`INVALID` or e.g. `SAVERS_INVALID_PRICE`). Failed rows never stop the others.
