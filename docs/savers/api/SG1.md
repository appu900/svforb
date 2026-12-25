# API handoff: SG1 — The open Savers items

**Built:** 25 Dec 2026 · **Gate: NOT RUN YET.** · **Unblocks:** app SG2, portal SG3. No migration. Only new fields and routes; the
shapes are in `../CONTRACT.md`, marked SG1.

| Screen | Now available |
|---|---|
| B00 | `example`: `feeMinor, netMinor, savefulShareMinor, donationMinor, savefulKeepsMinor` beside the two that were there |
| B11.1 | `windowStart, windowEnd` on `inGrace` and `noShows`; `listingId` on `noShows` |
| B12, B14, B15 | `imageUrl`, `kind` on every line, on preparation products and on the verified order |
| B16 | donating without a known weight → 400 `SAVERS_WEIGHT_REQUIRED`: ask for the weight and send again |
| B22, D02 | `commissionBps`, `siteTimezone` on each payment row |
| B24 | `proposedRefundPercent`; when resolved `outcome` (`FULL_REFUND`, `PARTIAL_REFUND`, `NO_REFUND`), `refundMinor`, `resolvedAt` |
| D01 | overview `collectedPct, noShowOrders, cancelledOrders`; `GET /savers/insights/weeks`; `GET /savers/insights/categories`; `top-sellers?kind=ALL` with `kind` on rows |
| D03 | `summary.collectedPct` |
| D05 | `POST /admin/savers/markets` |
| D06, D07 | `saversCommission { rateBps, marketRateBps, agreed }`, `feeLines[]`, `sitesTotalMinor` |

`commissionBps` is the rate stored on that order; `saversCommission` is the rate of the organisation (prices: now; modules: from
the 1st of next month, like the other prices there).

**Trying it:** `npm run savers:dev-fixtures` now makes real data. It **empties the local test database**, then builds a bakery with
2 sites, three weeks of orders, orders to hand over now (it prints the codes) and food left over. `owner@savers.test`, `staff@…`,
`admin@…`; the password is printed. It and `sell-more:dev-fixtures` replace each other's data.

**Open question for the user:** should choosing a site during Savers setup switch Savers on for it? Today a platform admin does that.
