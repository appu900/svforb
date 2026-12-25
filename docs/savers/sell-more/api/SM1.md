# API handoff: SM1 — Fees and market settings

**Built:** 25 Dec 2026 · **Gate: NOT RUN YET.** All milestones are built first, then tested together.
**Unblocks:** PM5, and D09 in PM4.

## Routes (platform admin; every write needs `reason`, 3–500 characters)
| Route | Notes |
|---|---|
| `GET /admin/sell-more/markets` | `{ rows: [Market] }` |
| `GET /admin/sell-more/markets/:code/settings` | `Market` |
| `POST /admin/sell-more/markets/:code/settings` | Any settings or fees + `effectiveFrom` (`YYYY-MM-DD`, tomorrow or later in the market). What is left out keeps its value. 201 `Market` |
| `GET /admin/sell-more/markets/:code/history` | `{ code, rows: [{ effectiveFrom, changedAt, changedBy: { userId, name }\|null, reason, changes: { <field>: { from, to } } }] }`, newest first |
| `POST /admin/sell-more/markets` | `{ code, name, currency, taxName, taxRateBps, timezone, reason }` → `Market`, status `NOT_SET_UP` until it has settings |
| `GET /admin/sell-more/overrides` | `{ rows: [{ organisationId, name, terms: FeeTerms\|null, since\|null, nextChangeAt\|null, reason }] }` |
| `POST /admin/organisations/:orgId/sell-more-terms` | `{ monthlyFeeMinor?, commission?, onboardingFeeMinor?, invoicedMonthly?, effectiveFrom, reason }` → `{ organisationId, name, effectiveFrom, terms }` |

```
Market   { code, name, currency, taxName, taxRateBps, timezone, status: LIVE|DRAFT|PAUSED|NOT_SET_UP, feesActive,
           current: Settings|null, scheduled: [Settings] }
Settings { effectiveFrom, reason, minimumOrderMinor, savingLimitPercent, freeMonths, answerHours, maxRounds,
           confirmBusinessDays, holidays[], openRequestLimit, notHumanEnabled, notHumanStates[], notHumanBusinessTypes[],
           termsVersion, termsUrl|null, commission: { calc: FLAT|TIERED, rateBps|null, tiers[] }|null, monthlyFeeMinor|null,
           onboardingFeeMinor|null, exampleOrder: { goodsMinor, commissionMinor }|null }
```
`feesActive: false` = the launch rate is not switched on, so nobody can publish yet.

## D06, D07
- `GET /savers/modules` and `GET /admin/organisations/:orgId/modules`: `sellMore` gains `terms: FeeTerms|null`,
  `termsActive`, `startsOn` (`YYYY-MM-DD`). The admin fee preview has the same three on a top-level `sellMore`.
- `POST /admin/organisations/:orgId/prices`: `sellMoreAgreement` accepts `tiers[]`, which replace `commissionBps`.

## Before release
Migration `20270106100000_sell_more_core` (new tables only, one new enum value). It copies existing agreements into
`org_fee_overrides`. Turning the AU rate on is a launch step (`DEPLOY.md`, SM12), not part of a migration.
