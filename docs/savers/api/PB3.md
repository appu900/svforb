# API handoff: PB3 — Portal endpoints: modules & enterprise prices

**Backend:** svforb · **Built by:** Basir · **Date:** 2026-12-13 · **Gate:** passed: tsc, lint (0 errors), build;
`npm test` 42 suites / 674; `npm run test:savers:int` 4 suites / 50; `npm run test:savers:e2e` 1 suite / 20 (first
HTTP specs); schema drift check empty.
**Unblocks:** Saveful-enterPrise PF3 (D07 enterprise modules) and PF5 (D06 admin modules & prices).
**Swagger tags:** `Savers modules`, `Savers admin: modules & prices`. **Fixtures:** none yet. The e2e spec
`test/savers/pb3-modules.e2e-spec.ts` builds the D06 deck organisation if you need sample data.

All routes are under `https://s4b.saveful.app/api/v1` with a business or admin JWT, and return 404 while `SAVERS_ENABLED` is off.

## Endpoints
| Route | Who | Notes |
|---|---|---|
| `GET /savers/modules` | Enterprise SUPER_ADMIN or ENTERPRISE_ADMIN (own org) | D07. Enterprise Admins see only the sites in their reach. |
| `PUT /savers/modules` `{ org?, sites?: [{siteId, module, enabled}] }` | Enterprise SUPER_ADMIN | Returns the same shape as GET, recalculated. |
| `GET /admin/organisations/:orgId/modules` | Platform admin | D06. Same shape. |
| `PUT /admin/organisations/:orgId/modules` `{ org?, sites?, reason }` | Platform admin | `reason` required. |
| `GET /admin/organisations/:orgId/prices` | Platform admin | Current and scheduled prices, commission override, Sell More terms. |
| `POST /admin/organisations/:orgId/prices` | Platform admin | `{ items?, saversCommissionBpsOverride?, sellMoreAgreement?, effectiveFrom: "2027-01-01", reason }` |
| `GET /admin/organisations/:orgId/monthly-fee-preview?asOf=` | Platform admin | `current` (prices today) vs `next` (prices from the 1st of next month). |

Full shapes: CONTRACT B.8 and §E (updated in this milestone), and Swagger.

### Example: GET /savers/modules (D06 deck organisation, 13 Dec 2026)
```json
{
  "billingModel": "PLAN", "scope": "ENTERPRISE", "currency": "AUD", "timezone": "Australia/Melbourne",
  "org": { "SAVERS": false, "CONNECT": true, "MFC": true, "SELL_MORE": false },
  "sites": [
    { "siteId": 101, "name": "Store 1", "billingCode": null,
      "modules": { "MFC": true, "CONNECT": true, "SAVERS": false }, "priceKey": "MFC_CONNECT", "monthlyFeeMinor": 12900 },
    { "siteId": 108, "name": "Store 8", "billingCode": null,
      "modules": { "MFC": false, "CONNECT": true, "SAVERS": false }, "priceKey": "CONNECT", "monthlyFeeMinor": 7900 }
  ],
  "sellMore": { "enabled": false, "monthlyFeeMinor": 0 },
  "prices": { "MFC": 7900, "CONNECT": 7900, "MFC_CONNECT": 12900, "SELL_MORE": 9900 },
  "monthlyFeeMinor": 88200, "monthlyFeeFrom": "2027-01-01", "complete": true
}
```
(Two of the eight sites shown.)

## Numbers the specs check (deck examples, through HTTP)
- D06: **$882** from 1 Jan 2027 (5 × $129 + 3 × $79) and **"now $1,032"** (5 × $147 + 3 × $99).
- D07: **$981** after Sell More ($99) is switched on.

## Screen rules
- Show "fees from {monthlyFeeFrom}" next to the monthly total. Today every organisation is on plan billing
  (`billingModel: "PLAN"`), so the figure is **information only** (R-MOD-05).
- A line with `monthlyFeeMinor: null` (and `complete: false`) means **price not set**. Show that, never $0.
- `billingCode` is always null until S16.
- Prices form (D06): `effectiveFrom` must be the **1st of a future month** (the date picker should offer only those).
  The server rejects anything else with `SAVERS_INVALID_PRICE`. Leave `siteId` out for the organisation price;
  Sell More has no site price.
- Prices are append-only. A new schedule replaces nothing; GET shows it under `scheduled` until its date arrives.

## Errors
| HTTP | code | When | Screen behaviour |
|---|---|---|---|
| 403 | `SAVERS_VIEW_ONLY` | Enterprise Admin tries PUT /savers/modules | Switches read-only for this role; hide Save |
| 403 | — | Other enterprise roles, a non-enterprise org, or a non-admin on `/admin/…` | Don't show the screen |
| 404 | `SAVERS_FORBIDDEN_SITE` | A site that isn't in the organisation | Reload the site list |
| 400 | `SAVERS_REASON_REQUIRED` | Admin PUT/POST without a reason | Highlight the reason field |
| 400 | `SAVERS_INVALID_PRICE` | Bad `effectiveFrom`, empty change, per-site Sell More, the same price twice | Show `message` |
| 402 | existing billing codes | Enterprise whose plan has lapsed tries a PUT | Existing billing banner |

## Not ready yet / known limits
- Switching Savers off at a site already runs the pause hook, but listings arrive in S5. E19 (listings paused, a paid
  order still collectable) is tested there.
- `offFrom` and `chargedNowMinor` (CONTRACT B.8) belong to module billing (S16) and are not returned yet.
- The Savers commission override is stored now and used by the fee engine from its `effectiveFrom`.
- Sell More terms are stored and shown only; nothing is charged.

## Changes to CONTRACT.md in this milestone
- B.8: the full response shape written out. Additions: `scope`, `currency`, `timezone`, `sellMore`, `complete`, and
  `sites[].priceKey`. Who may read and write.
- §E: shapes for admin `PUT …/modules`, `GET|POST …/prices` and `monthly-fee-preview`, plus the POST error codes.
