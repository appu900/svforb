# Saveful-Business app — API integration by milestone

This page lists, for each Saveful-Business milestone (BA0–BA10 in `milestones/2-saveful-business.md`), every svforb
call the milestone needs, with the request and response bodies. Read it with the screen designs open. The field
contract is `CONTRACT.md` (§A conventions, §B business API, §I error codes, §J socket). The per-milestone backend notes
are `api/S*.md` and `api/PB*.md`.

**Basics**

- **Base URL:** `https://s4b.saveful.app/api/v1` (`EXPO_PUBLIC_API_BASE_URL`). Every path below starts with `/api/v1`.
  Swagger: `https://s4b.saveful.app/api/docs`. OpenAPI JSON: `https://s4b.saveful.app/api/docs/openapi.json`.
  Live svforb runs Stripe in **test mode** on the production database, so use only the test organisation Basir gives you.
- **Auth:** `Authorization: Bearer <business JWT>`. This is the same JWT the app already uses for every svforb call:
  the existing axios instance and its auth/refresh interceptors (BA0 task 5) attach it. In Swagger, use "Authorize"
  with that JWT. Charity, farmer-consumer and driver users get `404` on Savers routes. When `SAVERS_ENABLED` is off on
  the server, every `/savers/*` route answers `404`: treat that as "Savers not available" (BA0 task 2).
- **Site scoping:** there is no site header. Routes take the site's Int id as `siteId`, either as a query
  parameter (`?siteId=12`), in the body (`{ "siteId": 12 }`) or in the path (`/savers/sites/:siteId/...`). Send the
  current site from `saversStore.currentSiteId`. Listings, products, orders and issues use string public ids (cuid).
  A site outside the user's reach returns `404` `SAVERS_FORBIDDEN_SITE`.
- **Errors:** `{ "statusCode": 409, "code": "SAVERS_…", "message": "…", "details": { … } }` (`details` is optional).
  Branch on `code` and never on `message`. Plain validation errors from Nest (a missing or unknown field, a bad format)
  have **no `code`**. They look like `{ statusCode: 400, message: string | string[], error: "Bad Request" }`. Unknown
  body fields are rejected (`forbidNonWhitelisted`). They point to a client bug, so show the generic error.
- **Lists:** request `?page=1&pageSize=25` (`pageSize` at most 100). The response is
  `{ "rows": [...], "pagination": { "page", "pageSize", "total", "totalPages" } }`.
- **Money and time:** money is in integer minor units (`…Minor`, e.g. `450` = $4.50) with a `currency`. Show it
  with `formatMoney(minor, currency)` and never compute prices, fees or shares in the app. Times are ISO-8601 UTC. Show
  them in the site's timezone (`siteTimezone` when a response has it). `foodDate` is `YYYY-MM-DD`, and `…Local` times
  are site-local `"HH:mm"`.
- **Idempotency-Key:** a uuid v4 sent as a header. Create **one key per user action** and send the same key again on
  every retry of that action. The same key with the same body returns the same result. The same key with a different
  body returns `409 SAVERS_IDEMPOTENCY_CONFLICT`. In svforb the header is **required** (a missing one gets `400`) on
  `POST /savers/orders/:orderId/handover`, `POST /savers/sites/:siteId/close-today`, `POST /savers/listings/:id/donate` and
  `POST /savers/listings/bulk`. It is **optional** on `POST /savers/recurring-rules`. **No other business route reads
  it.** This includes publish, relist and recall, so guard double taps in the UI there (see each endpoint).
- **Fixtures:** the recorded examples are in `docs/savers/contracts/fixtures/business/*.json` (this repo:
  `savers-milestones/contracts/fixtures/business/`). Each file is an object keyed by case (`request`, `response200`,
  `response409AlreadyCollected`, …). The **Request** and **Response** blocks below are copied verbatim from those files.
  They are real responses recorded by svforb's e2e tests (`npm run savers:contract:write`), so ids, dates and names
  are test values. Values like `"<siteId>"` or `"<iso>"` are placeholders the recorder put in. Long arrays are cut to
  2 elements, with a note under the block. A block labelled **Example from CONTRACT (not a recorded fixture)** was
  written from `CONTRACT.md` §B or a handoff note, and no test recorded it.

**Errors that can come from any Savers route** (each endpoint's table lists only its own codes):

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | — (no code) | Validation: missing, unknown or badly formatted field | Generic "Something went wrong. Please try again." (client bug) |
| 403 | `SAVERS_VIEW_ONLY` | View-only Enterprise Admin on any write | Hide write buttons for view-only users. If the call happens anyway, show a read-only message |
| 403 | `SAVERS_MODULE_OFF` | Savers is switched off for the site (`details.siteId` / `details.module`) | The upsell that **explains only** (no buy link) |
| 404 | — / `SAVERS_FORBIDDEN_SITE` | `SAVERS_ENABLED` off, wrong role (charity/farmer/driver), id out of reach | "Not available" / the shared generic not-found message |
| — | (network error) | axios network error, no response | Offline state with retry |

## Contents

- [BA0 — Foundation](#ba0--foundation)
- [BA1 — Entry points & activation (B01, B02, B00)](#ba1--entry-points--activation)
- [BA2 — My Products (B03, B04A, B04B, B04C)](#ba2--my-products)
- [BA3 — Create listing flow (B05–B08)](#ba3--create-listing-flow)
- [BA4 — My Listings, manage, close for today (B09, B10, B10.1)](#ba4--my-listings-manage-close-for-today)
- [BA5 — Collections & handover + realtime (B11–B15)](#ba5--collections--handover--realtime)
- [BA6 — Remaining food, donate, issues, recalls (B16, B24)](#ba6--remaining-food-donate-issues-recalls)
- [BA7 — Savers Insights & payments (B17–B23)](#ba7--savers-insights--payments)
- [BA8 — Push notifications & preferences](#ba8--push-notifications--preferences)
- [BA9 — Listing efficiency (recurring, bulk, defaults)](#ba9--listing-efficiency)
- [BA10 — QA walk & release](#ba10--qa-walk--release)
- [Endpoint index](#endpoint-index)

---

## BA0 — Foundation

Screens: none (env, API client, types, utils, site store, deep links, socket client).

BA0 has no endpoints of its own. It builds what every later milestone calls:

- `src/services/savers/saversApi.ts`: one function for each route in the [Endpoint index](#endpoint-index), all
  on the existing axios instance. The four routes with a required `Idempotency-Key` (see Basics) take the key as a
  parameter. The caller creates the key once per user action (`src/utils/mfcId.ts` uuid helper) and passes the same
  key again on retry.
- `src/services/savers/types.ts`: types for the request and response shapes below and the §I `code` union.
- `src/services/savers/errors.ts`: `getSaversError(e)` reads `e.response.data.code / message / details`. Validation
  400s have no `code`, so fall back to the generic copy.
- `src/services/savers/saversSocket.ts`: see [BA5 → Realtime](#realtime-socket-savers-namespace).
- Deep links: the server sends `savefulbusiness://savers/activation`, `savefulbusiness://savers/orders/:orderId`,
  `savefulbusiness://savers/listings/:listingId` **and** `savefulbusiness://savers/issues/:issueId`. That last one
  comes with push `SAVERS_ISSUE_RAISED`, and BA0 task 9 does not map it yet (see BA8).
- Site picker: its list is `GET /savers/activation` → `steps.sites.selected` (see BA1).

---

## BA1 — Entry points & activation

Screens: B01 Business Home (Savers card), B02 Savers Home, B00 Activation checklist.

### GET /api/v1/savers/activation

- **Who:** any business role of the organisation, including the view-only Enterprise Admin. No paid plan needed.
- **Headers:** none extra. **Query:** none.
- **Screen:** B01 card state: `status` `NOT_STARTED` / `PENDING_VERIFICATION` → "Set up Savers" (B00), `ACTIVE` → B02,
  `SUSPENDED` → "Your Saveful Savers account is paused" with no actions. B00 shows each step's `state` (`TODO`,
  `VERIFY` [payout only], `DONE`). Show commission (`market.commissionBps`, 2000 = 20%) and the example "For a $10.00
  sale, you receive about $7.60" (`example.saleMinor`, `example.businessGetsMinor`) exactly as returned. Show the
  donation line only when `market.donationEnabled`. Activate stays disabled until `canActivate` and the terms box is
  ticked. `status: "ACTIVE"` with `acceptedTermsVersion !== termsVersion` means "accept the new terms" (`POST activate`
  again). `businessDetails.missing` ⊂ `name, address, abn` links to the profile screen.
  `sites.selected[].missing` ⊂ `geolocation, timezone, collectionHours, collectionInstructions, state, market,
  saversOff` gives the fix-it rows that link to the existing site edit screen. The header site picker lists
  `steps.sites.selected`. Never cached: fetch again after every write and on app focus.

**Response 200 — not started** (`activation.json` → `response200NotStarted`)

```json
{
  "status": "NOT_STARTED",
  "market": {
    "code": "AU",
    "currency": "AUD",
    "commissionBps": 2000,
    "donationEnabled": true,
    "donationShareBps": 1000,
    "donationRecipientName": "Thankful for Farmers (Thankful Foundation)"
  },
  "example": {
    "saleMinor": 1000,
    "businessGetsMinor": 760
  },
  "steps": {
    "businessDetails": {
      "state": "DONE",
      "missing": []
    },
    "payoutAccount": {
      "state": "TODO",
      "requirementsDue": []
    },
    "foodSafety": {
      "state": "TODO",
      "statesRequiringRegistration": []
    },
    "sites": {
      "state": "TODO",
      "selected": []
    }
  },
  "termsVersion": "savers-business-2026-12",
  "acceptedTermsVersion": null,
  "canActivate": false
}
```

**Response 200 — active** (`activation.json` → `response200Active`)

```json
{
  "status": "ACTIVE",
  "market": {
    "code": "AU",
    "currency": "AUD",
    "commissionBps": 2000,
    "donationEnabled": true,
    "donationShareBps": 1000,
    "donationRecipientName": "Thankful for Farmers (Thankful Foundation)"
  },
  "example": {
    "saleMinor": 1000,
    "businessGetsMinor": 760
  },
  "steps": {
    "businessDetails": {
      "state": "DONE",
      "missing": []
    },
    "payoutAccount": {
      "state": "DONE",
      "requirementsDue": []
    },
    "foodSafety": {
      "state": "DONE",
      "statesRequiringRegistration": [
        "NSW",
        "VIC"
      ]
    },
    "sites": {
      "state": "DONE",
      "selected": [
        {
          "siteId": 1,
          "name": "Melbourne",
          "missing": []
        },
        {
          "siteId": 2,
          "name": "Sydney",
          "missing": []
        }
      ]
    }
  },
  "termsVersion": "savers-business-2026-12",
  "acceptedTermsVersion": "savers-business-2026-12",
  "canActivate": false
}
```


`statesRequiringRegistration` (the states of the selected sites) decides which registration fields the food-safety
form shows.

**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 404 | — | Charity, farmer-consumer or driver user; `SAVERS_ENABLED` off | Hide the Savers card |

### POST /api/v1/savers/activation/food-safety

- **Who:** head office only: Enterprise Super Admin, or the owner / ORG_ADMIN of a non-enterprise organisation.
  STAFF and SITE_ADMIN get `403`, and view-only gets `403 SAVERS_VIEW_ONLY`. Hide the form actions for them.
- **Headers:** none extra.
- **Body:** `foodRegistrations: [{ state, number }]` with `state` an AU state and `number` 1–64 characters, one for each
  state in `statesRequiringRegistration`. It replaces any earlier list. `insuranceConfirmed` must be `true`.
  `declarationText` is 1–2000 characters: send the exact declaration text you showed.
- **Screen:** B00 Food safety step. Save sites first, because they decide `statesRequiringRegistration`. The
  response is the full `GET /savers/activation` shape: replace your cached copy with it.

**Request**: Example from CONTRACT (not a recorded fixture)

```json
{
  "foodRegistrations": [{ "state": "VIC", "number": "<registration number>" }],
  "insuranceConfirmed": true,
  "declarationText": "<the declaration text shown on B00, verbatim>"
}
```

**Response 200:** the same shape as `GET /savers/activation` (see the fixtures above). No separate fixture.

**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | — | `insuranceConfirmed` not `true`, unknown state, missing field | Inline on the form (client bug if it reaches users) |
| 403 | `SAVERS_VIEW_ONLY` / — | View-only / not head office | Hide the actions |

### PUT /api/v1/savers/activation/sites

- **Who:** head office only (as above).
- **Body:** `{ siteIds: number[] }`. It replaces the participating sites. An empty list `[]` is allowed, values
  must be unique, and each site must belong to the organisation and have Savers switched on.
- **Screen:** B00 Sites multi-select. Get the organisation's sites with the app's existing sites call. After
  saving, render the `missing` rows from the returned activation.

**Request**: Example from CONTRACT (not a recorded fixture)

```json
{ "siteIds": [12] }
```

**Response 200:** the same shape as `GET /savers/activation`.

**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 403 | `SAVERS_MODULE_OFF` | A site with Savers switched off (`details.siteId`) | "Switch on Saveful Savers for this site first" |
| 403 | `SAVERS_VIEW_ONLY` / — | View-only / not head office | Hide the actions |
| 404 | `SAVERS_FORBIDDEN_SITE` | A site of another organisation | Generic not-found |

### POST /api/v1/savers/activation/payout-link

- **Who:** head office only.
- **Body:** `{ target: "APP" | "PORTAL" }`. The app always sends `"APP"`.
- **Screen:** B00 Payout account step. Open `url` with
  `WebBrowser.openAuthSessionAsync(url, 'savefulbusiness://savers/activation')`. Stripe sends the browser to the public
  `GET /savers/activation/stripe-return`, which redirects with a 302 to
  `savefulbusiness://savers/activation?result=RETURN|REFRESH`. The app never calls `stripe-return` itself.
  `result=RETURN`: fetch the activation again, then poll every 3 s for up to 30 s until the payout step is `DONE`, then
  show "We'll let you know". `result=REFRESH`: the link expired, so request a new link once and open it again. The link
  is single-use and short-lived: request a new one on every tap and never store it. When the step is `VERIFY`, show
  "Verifying…" and a "Continue with Stripe" button, which requests a new link.

**Request**: Example from CONTRACT (not a recorded fixture)

```json
{ "target": "APP" }
```

**Response 200** (`activation-payout-link.json` → `response200`)

```json
{
  "url": "https://connect.fake.test/setup/e/acct_fake_1?account=acct_fake_1&return_url=https%3A%2F%2Fsvforb.test%2Fapi%2Fv1%2Fsavers%2Factivation%2Fstripe-return%3Ftarget%3DAPP%26result%3DRETURN&refresh_url=https%3A%2F%2Fsvforb.test%2Fapi%2Fv1%2Fsavers%2Factivation%2Fstripe-return%3Ftarget%3DAPP%26result%3DREFRESH",
  "expiresAt": "2026-12-14T00:26:43.262Z"
}
```


(Recorded with the fake payment provider. Live returns a `https://connect.stripe.com/...` URL.)

**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 403 | `SAVERS_VIEW_ONLY` / — | View-only / not head office | Hide the step button |
| 409 | `SAVERS_MARKET_NOT_LIVE` | The organisation's market is not live | "Saveful Savers isn't available here yet" |
| 503 | — | Server return URLs not configured | "Try again later" |

### POST /api/v1/savers/activation/activate

- **Who:** head office only. A suspended business gets `403`.
- **Body:** `termsVersion` is the `termsVersion` you displayed (≤ 100 characters). `accepted` must be `true` (the
  terms box). Sending the same terms again returns `200` and changes nothing.
- **Screen:** B00 Activate button, and the new-terms acceptance. Enable it only when `canActivate` and the box is
  ticked. The response is the activation in the `GET` shape with `status: "ACTIVE"`. Then go to B02.

**Request**: Example from CONTRACT (not a recorded fixture)

```json
{ "termsVersion": "savers-business-2026-12", "accepted": true }
```

**Response 200:** the `GET /savers/activation` shape, as in `activation.json` → `response200Active` above.

**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | `SAVERS_TERMS_REQUIRED` | `accepted` not true, or an old `termsVersion` (`details.termsVersion` = current) | Fetch again and show the current terms |
| 400 | — | Steps not done: `details.incompleteSteps` (e.g. `["sites"]`) | Fetch again and highlight those steps |
| 403 | `SAVERS_VIEW_ONLY` / — | View-only / not head office / suspended | Hide the button |
| 409 | `SAVERS_MARKET_NOT_LIVE` | Market not live | "Saveful Savers isn't available here yet" |
| 409 | `SAVERS_PAYOUT_NOT_READY` | Stripe has not verified payouts | Show the payout step |

### GET /api/v1/savers/business-payment-method

- **Who:** head office and the view-only Enterprise Admin. Other roles get `403`, so hide the "Backup card" row for
  them.
- **Screen:** B00 "Backup card for business charges" row: "Visa •••• 4242, expires 12/30". The response is JSON
  `null` when no card is saved. For direct debit (`brand: "au_becs_debit"`), `expMonth` and `expYear` are `null`.
  The app has no Stripe SDK, so "Add / change card" opens
  `${PORTAL_ORIGIN}/business/savers/activation#backup-card` in `WebBrowser`. On return, fetch again, polling every
  1 s for up to 10 s, because the card appears after Stripe's webhook. `POST /savers/business-payment-method/setup`
  and `DELETE /savers/business-payment-method` exist (head office only), but the portal page calls them, not the app.

**Response 200** (`business-payment-method.json` → `response200`)

```json
{
  "brand": "visa",
  "last4": "4242",
  "expMonth": 12,
  "expYear": 2030
}
```


When nothing is saved, the body is the JSON literal `null`.

**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 403 | — | Not head office / view-only Enterprise Admin | Hide the row |

### B02 counts (calls documented in other milestones)

- **"My Listings … {n} available now":** `GET /savers/listings?siteId=<current>&tab=ACTIVE&pageSize=1`, then
  `pagination.total` (the count of ACTIVE listings). Details are in [BA4](#get-apiv1saverslistings).
- **"See Who Is Collecting … {n} orders awaiting collection":** `GET /savers/collections?siteId=<current>`, then
  `counts.awaitingOrders`. Details are in [BA5](#get-apiv1saverscollections).
- **Banner linking to B00:** show it when any listing write returns `SAVERS_PAYOUT_NOT_READY`, `SAVERS_NOT_ACTIVATED`
  or `SAVERS_TERMS_REQUIRED`, or on push `SAVERS_VERIFICATION_CHANGED`.
- Load the two counts in parallel with `Promise.all`.

---

## BA2 — My Products

Screens: B03 List food, B04A saved bags, B04B saved items, B04C product details.

Product routes don't need Savers switched on at the site, and they need no paid plan.

### GET /api/v1/savers/products

- **Who:** any business role with a site in reach.
- **Query:** `kind=BAG|ITEM`, `siteId` (always send the current site), `q` (≤ 100 characters; matches name,
  description and SKU, any case; debounce 300 ms), `page`, `pageSize` (≤ 100, default 25).
- **Screen:** B04A (`kind=BAG`) and B04B (`kind=ITEM`). The order is recently used first (`lastListedAt` desc), then
  newest. Shared library products (`scope: "ORG"`) show at every site. If the first page with no `q` has empty `rows`,
  go straight to B05A / B05C (R-PRD-02). `referencePriceMinor` is "Min. value" for bags and "Retail" for items. If
  `imageUrl` is null, use the taxonomy `standardImages` entry for `categoryKey`. "List this" goes to B06A / B06C with
  the product prefilled (send `productId` in the create call).

**Response 200** (`products-list.json` → `response200`)

```json
{
  "rows": [
    {
      "id": "cmxmj2nlu0003ntrfdymeqt8p",
      "kind": "ITEM",
      "name": "Greek yoghurt pot 170 g",
      "description": "Fresh chicken, salad and mayo on a crusty roll.",
      "categoryKey": "DAIRY_EGGS",
      "foodType": "READY_TO_EAT",
      "imageUrl": null,
      "referencePriceMinor": 900,
      "saverPriceMinor": 450,
      "netWeightKg": 0.17,
      "storage": "CHILLED",
      "allergens": [
        "MILK"
      ],
      "mayContainAllergens": false,
      "typicalContents": [],
      "scope": "ORG",
      "siteId": null,
      "lastListedAt": null
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 25,
    "total": 1,
    "totalPages": 1
  }
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 404 | `SAVERS_FORBIDDEN_SITE` | `siteId` outside the user's reach | The shared generic not-found message |

### GET /api/v1/savers/products/:id

- **Who:** as the list. **Query:** `siteId` (send the current site so `stock` is filled).
- **Screen:** B04C. Show `stock` exactly as returned: "Listed on Saveful Savers" `listedSavers`, "Listed on Sell More"
  `listedSellMore`, "Offered on Saveful Connect" `offeredConnect`, "Not listed" `notListed`. `onHandUnits: null`
  means stock isn't tracked: hide "Stock today" and "Not listed". `stock: null` means no site applies, so send
  `siteId`. Hide Edit / Archive on a shared library product unless the user is head office. Never cached.

**Response 200** (`product.json` → `response200`)

```json
{
  "id": "cmxmj2oaa000ontrft19u5s9s",
  "kind": "ITEM",
  "name": "Greek yoghurt pot 170 g",
  "description": "Fresh chicken, salad and mayo on a crusty roll.",
  "categoryKey": "DAIRY_EGGS",
  "foodType": "READY_TO_EAT",
  "imageUrl": null,
  "referencePriceMinor": 900,
  "saverPriceMinor": 450,
  "netWeightKg": 0.17,
  "storage": "CHILLED",
  "allergens": [
    "MILK"
  ],
  "mayContainAllergens": false,
  "typicalContents": [],
  "scope": "ORG",
  "siteId": null,
  "lastListedAt": null,
  "dietary": [],
  "storageNotes": null,
  "itemsPerCarton": 12,
  "cartonsPerPallet": null,
  "sku": "CC-YP170",
  "gtin": null,
  "createdAt": "2026-12-14T00:22:00.562Z",
  "updatedAt": "2026-12-14T00:22:00.562Z",
  "stock": {
    "siteId": 1,
    "onHandUnits": 36,
    "listedSavers": 6,
    "listedSellMore": 24,
    "offeredConnect": 0,
    "notListed": 6,
    "onHandKg": 6.12
  }
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 404 | — | Product does not exist, is archived, or belongs to a site out of reach | Generic not-found |
| 404 | `SAVERS_FORBIDDEN_SITE` | `siteId` out of reach | Generic not-found |

### PATCH /api/v1/savers/products/:id

- **Who:** SITE product: any non-view-only role at that site. ORG (shared library) product: head office only.
- **Body:** any subset of the `POST /savers/products` fields, except `kind`, `scope` and `siteId`. Nullable fields
  accept `null` to clear them. Limits: `name` ≤ 120, `description` ≤ 1000, `typicalContents` ≤ 20 × 40 characters
  (bags only), `allergens` taxonomy keys, `dietary` ≤ 10 keys, `storageNotes` ≤ 500, `netWeightKg` 0.001–10000 (3
  decimals), `sku` ≤ 64, `gtin` 8/12/13/14 digits, prices 1–10,000,000 minor units, `imageUrl` https.
- **Screen:** B04C Edit. The response is the `GET :id` shape.

**Request**: Example from CONTRACT (not a recorded fixture)

```json
{ "name": "Chicken Sandwich", "saverPriceMinor": 450, "imageUrl": null }
```

**Response 200:** the `GET /savers/products/:id` shape (see above).

**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | `SAVERS_INVALID_PRICE` | Saver price ≥ reference price | Message on the Saver price field |
| 403 | `SAVERS_VIEW_ONLY` / — | View-only / non-head-office edit of a shared product | Hide Edit |
| 404 | — | Not found / archived | Generic not-found |

### DELETE /api/v1/savers/products/:id

- **Who:** as PATCH. **Body:** none.
- **Screen:** B04C Archive, after the confirm modal. The response is `204` with no body. The product then returns
  `404` and disappears from lists.

**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 403 | `SAVERS_VIEW_ONLY` / — | View-only / non-head-office on a shared product | Hide Archive |
| 404 | — | Already archived / not found | Fetch the list again |

### POST /api/v1/savers/products

- Optional for BA2: the milestone's screens save products through `saveAsProduct` on the listing (BA3). Listed here
  because B.2 provides it.
- **Who:** SITE product: any non-view-only role at that site. ORG product: head office only.
- **Body:** required `kind, scope ("ORG"|"SITE"), name, description, categoryKey, foodType, storage`, plus `siteId`
  for `SITE` (and none for `ORG`). The other fields and limits are as PATCH. `foodType: "MIXED"` is for bags only.

**Request**: Example from CONTRACT (not a recorded fixture) (handoff `api/S3.md`)

```json
{ "kind": "ITEM", "scope": "SITE", "siteId": 12, "name": "Chicken Sandwich",
  "description": "Fresh chicken, salad and mayo on a crusty roll.", "categoryKey": "SANDWICHES_WRAPS",
  "foodType": "READY_TO_EAT", "storage": "CHILLED", "imageUrl": null, "allergens": ["GLUTEN", "EGG"],
  "mayContainAllergens": false, "dietary": [], "typicalContents": [], "storageNotes": null, "netWeightKg": null,
  "itemsPerCarton": null, "cartonsPerPallet": null, "sku": null, "gtin": null,
  "referencePriceMinor": 900, "saverPriceMinor": 450 }
```

**Response 201:** the `GET /savers/products/:id` shape.

**Errors**: as PATCH, plus `404 SAVERS_FORBIDDEN_SITE` (a `siteId` out of reach).

### GET /api/v1/savers/taxonomy

- **Who:** any business role. **Query:** `siteId` (picks the market; without it, the organisation's market is used).
- **Screen:** keep it in `saversStore` for the session. It supplies category labels (B05C1 dropdown, B23 food type
  labels), `foodTypes`, `foodDateTypes` (B06 chips), `storageKinds`, allergen and dietary chips, and `standardImages`
  (the photo picker's "standard image" and the fallback image). Allergen keys are upper case and are what products
  and listings store.

**Response 200** (`taxonomy.json` → `response200`)

```json
{
  "categories": [
    {
      "key": "SANDWICHES_WRAPS",
      "label": "Sandwiches & Wraps"
    },
    {
      "key": "BAKERY",
      "label": "Bakery"
    }
  ],
  "foodTypes": [
    "READY_TO_EAT",
    "INGREDIENT"
  ],
  "foodDateTypes": [
    "USE_BY",
    "BEST_BEFORE"
  ],
  "storageKinds": [
    "AMBIENT",
    "CHILLED"
  ],
  "allergens": [
    {
      "key": "GLUTEN",
      "label": "Gluten"
    },
    {
      "key": "EGG",
      "label": "Egg"
    }
  ],
  "dietary": [
    {
      "key": "VEGETARIAN",
      "label": "Vegetarian"
    },
    {
      "key": "VEGAN",
      "label": "Vegan"
    }
  ],
  "standardImages": [
    {
      "categoryKey": "SANDWICHES_WRAPS",
      "url": "https://.s3..amazonaws.com/savers/standard-images/sandwiches-wraps.jpg"
    },
    {
      "categoryKey": "BAKERY",
      "url": "https://.s3..amazonaws.com/savers/standard-images/bakery.jpg"
    }
  ]
}
```

(trimmed `categories`: 9 rows in the fixture) (trimmed `foodTypes`: 3 rows in the fixture) (trimmed `foodDateTypes`: 3 rows in the fixture) (trimmed `storageKinds`: 3 rows in the fixture) (trimmed `allergens`: 13 rows in the fixture) (trimmed `dietary`: 5 rows in the fixture) (trimmed `standardImages`: 9 rows in the fixture)


All values that were cut, for reference: `foodTypes` = `READY_TO_EAT, INGREDIENT, MIXED`; `foodDateTypes` =
`USE_BY, BEST_BEFORE, NOT_APPLICABLE`; `storageKinds` = `AMBIENT, CHILLED, FROZEN`. The fixture has 9 categories, 13
allergens, 5 dietary tags and one standard image per category. The `standardImages` URLs in the fixture are test
values with an empty bucket name.

**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 409 | `SAVERS_MARKET_NOT_LIVE` | No market for the site/organisation | "Saveful Savers isn't available here yet" |

---

## BA3 — Create listing flow

Screens: B05A / B05C / B05C1 food details, B06A / B06C price & collection, B07A / B07B confirm, B08A / B08B
published.

Also used here: `GET /savers/taxonomy` ([BA2](#get-apiv1saverstaxonomy)), `GET /savers/activation` for
`termsVersion` ([BA1](#get-apiv1saversactivation)), and `GET /savers/sites/:siteId/settings` to prefill the window
and instructions ([BA9](#get-apiv1saverssitessiteidsettings)). To change a draft while going back and forth, use
`PATCH /savers/listings/:id` ([BA4](#patch-apiv1saverslistingsid)).

**Who (all listing routes):** anyone who may list at the site: owner, head office, SITE_ADMIN and STAFF at their
sites. The view-only Enterprise Admin reads only (`403 SAVERS_VIEW_ONLY`). No paid plan is needed, and nothing is
cached.

### POST /api/v1/savers/products/photos

- **Who:** any non-view-only role. **Body:** `contentType` (≤ 100 characters): JPEG, PNG, WebP or HEIC/HEIF.
- **Screen:** B05A / B05C photo. `PUT` the file to `uploadUrl` within 5 minutes with the same `Content-Type`, then
  send `url` as `imageUrl` on the listing or product. `imageUrl` must be https. A standard image's `url` from the
  taxonomy can be used as `imageUrl` too.

**Request**: Example from CONTRACT (not a recorded fixture)

```json
{ "contentType": "image/jpeg" }
```

**Response 201**: Example from CONTRACT (not a recorded fixture)

```json
{ "uploadUrl": "<presigned S3 PUT url>", "url": "<https url to save as imageUrl>" }
```

**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | — | Not an image type | "Choose a JPEG, PNG, WebP or HEIC photo" (generic) |
| 403 | `SAVERS_VIEW_ONLY` | View-only | Hide photo upload |

### POST /api/v1/savers/listings/estimate

- **Body:** `siteId`, `kind` (`BAG`|`ITEM`), `referencePriceMinor` (1–10,000,000), `saverPriceMinor` (0–10,000,000).
  It doesn't write anything.
- **Screen:** B06A / B06C live panels, debounced 400 ms: "Customer saves" = `savingMinor` / `savingPct`. "You
  receive about" = `estimatedBusinessShareMinor`. Never show a number the client computed.

**Request** (`listings-estimate.json` → `request`)

```json
{
  "siteId": "<siteId>",
  "kind": "ITEM",
  "referencePriceMinor": 900,
  "saverPriceMinor": 450
}
```

**Response 200** (`listings-estimate.json` → `response200`)

```json
{
  "savingMinor": 450,
  "savingPct": 50,
  "estimatedBusinessShareMinor": 330,
  "commissionBps": 2000,
  "estimatedFeeMinor": 38
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 404 | `SAVERS_FORBIDDEN_SITE` | Site out of reach | Generic not-found |
| 409 | `SAVERS_MARKET_NOT_LIVE` | Market not live | "Saveful Savers isn't available here yet" |

### POST /api/v1/savers/listings

- **Purpose:** creates a **DRAFT** (`201`). Fields you leave out are filled from `productId` (the product's public
  id). Without a product, these are required: `siteId, kind, name, description, categoryKey, foodType, storage,
  referencePriceMinor, saverPriceMinor, quantityTotal, collectionStart, collectionEnd, foodDateType`, and for items
  also `allergens` (`[]` = "None").
- **Limits:** `name` ≤ 120, `description` ≤ 1000, `instructions` ≤ 500, `typicalContents` ≤ 20 × 40 characters,
  `dietary` ≤ 10, `quantityTotal` 1–999, `maxPerCustomer` 1–999 or null, `batchNumber` ≤ 64,
  `availableFrom` null = now. `collectionStart` and `collectionEnd` are UTC instants: the window lasts at most 24 h and
  starts no earlier than `availableFrom`. `foodDate` is a site-local `YYYY-MM-DD` (null for `NOT_APPLICABLE`).
  `foodDateTime` is a site-local `"HH:mm"` use-by time (null = the market rule, AU 23:59). `saveAsProduct` ("Save
  for future listings") is applied at publish.
- **Headers:** no Idempotency-Key. A double tap makes two drafts, so disable the button while the request runs.
- **Screen:** leaving step 2. Keep the returned `id` and `version` for PATCH and publish. Show `warnings:
  ["OUTSIDE_COLLECTION_HOURS"]` as a soft warning that never blocks.

**Request**: Example from CONTRACT (not a recorded fixture) (CONTRACT B.3)

```json
{ "siteId": 12, "productId": "ck…", "saveAsProduct": true, "kind": "ITEM", "name": "Chicken Sandwich",
  "description": "…", "categoryKey": "SANDWICHES_WRAPS", "foodType": "READY_TO_EAT", "imageUrl": "https://…",
  "allergens": ["GLUTEN","EGG"], "mayContainAllergens": false, "dietary": [], "typicalContents": [],
  "storage": "CHILLED", "instructions": "Keep chilled. Collect at the front counter.",
  "referencePriceMinor": 900, "saverPriceMinor": 450, "quantityTotal": 10, "maxPerCustomer": null,
  "availableFrom": "2026-11-30T01:00:00Z", "collectionStart": "2026-11-30T01:00:00Z",
  "collectionEnd": "2026-11-30T03:00:00Z", "foodDateType": "USE_BY", "foodDate": "2026-12-01",
  "foodDateTime": null, "batchNumber": null }
```

**Response 201 — draft** (`listing.json` → `create201Draft`)

```json
{
  "id": "cmxmj25k10007ntrfrl4dotl1",
  "siteId": 1,
  "kind": "ITEM",
  "name": "Chicken Sandwich",
  "imageUrl": null,
  "categoryKey": "SANDWICHES_WRAPS",
  "referencePriceMinor": 900,
  "saverPriceMinor": 450,
  "currency": "AUD",
  "quantityTotal": 10,
  "sold": 0,
  "reserved": 0,
  "withdrawn": 0,
  "remaining": 10,
  "availableFrom": "2026-11-30T00:00:00.000Z",
  "collectionStart": "2026-11-30T04:00:00.000Z",
  "collectionEnd": "2026-11-30T06:00:00.000Z",
  "status": "DRAFT",
  "derivedStatus": "DRAFT",
  "pausedReason": null,
  "version": 0,
  "awaitingConfirmation": false,
  "productId": null,
  "recurringRuleId": null,
  "description": "Fresh chicken, salad and mayo on a crusty roll.",
  "foodType": "READY_TO_EAT",
  "allergens": [
    "GLUTEN",
    "EGG"
  ],
  "mayContainAllergens": false,
  "dietary": [],
  "typicalContents": [],
  "storage": "CHILLED",
  "instructions": "Keep chilled. Collect at the front counter.",
  "savingMinor": 450,
  "savingPct": 50,
  "maxPerCustomer": null,
  "batchNumber": null,
  "foodDateType": "USE_BY",
  "foodDate": "2026-12-01",
  "foodDateTime": null,
  "saveAsProduct": false,
  "publishedAt": null,
  "endedAt": null,
  "warnings": [],
  "createdAt": "2026-12-14T00:21:36.289Z",
  "updatedAt": "2026-12-14T00:21:36.291Z"
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | `SAVERS_INVALID_PRICE` | Saver price ≤ 0, not below the reference price, or not whole cents | Inline on the Saver price |
| 400 | `SAVERS_DISCOUNT_TOO_LOW` | Below the market minimum (`details.minDiscountBps`) | "Discount must be at least N%" |
| 400 | `SAVERS_INVALID_QUANTITY` | Not 1–999 | Inline on quantity |
| 400 | `SAVERS_INVALID_WINDOW` | End before start, longer than 24 h, already over, food date missing / not allowed | Inline on the window / date |
| 400 | `SAVERS_WINDOW_AFTER_USE_BY` | Window ends after the use-by (`details.useBy`) | Inline on the window |
| 403 | `SAVERS_VIEW_ONLY` / — | View-only / `saveAsProduct` on a shared product by a non-head-office user | Hide / untick "Save as product" |
| 404 | `SAVERS_FORBIDDEN_SITE` / — | Site out of reach / `productId` not found | Generic not-found |
| 409 | `SAVERS_MARKET_NOT_LIVE` | Market not live | "Saveful Savers isn't available here yet" |

### POST /api/v1/savers/listings/:id/publish

- **Body:** `declarationAccepted` (the B07 food-safety tick, unticked by default), `termsVersion` (≤ 64 characters,
  the `termsVersion` from `GET /savers/activation`).
- **Headers:** svforb does **not** read an Idempotency-Key here (BA3 task 3 says to send one; it would be ignored).
  A second publish of the same listing returns `409` (not a draft), so it never publishes twice. Disable Publish
  while the request runs. If you get a `409` with no code after a retry, fetch `GET /savers/listings/:id` and
  continue if it is `LIVE` / `SCHEDULED`.
- **Screen:** B07 → B08A (`derivedStatus` `LIVE`) or B08B (`SCHEDULED`, when `availableFrom` is in the future).
  Publish checks these in order: activation, terms, site selected in B00, module on, market live, payouts verified.

**Request**: Example from CONTRACT (not a recorded fixture) (the same body is recorded for `confirm` in
`recurring-confirm.json` → `request`)

```json
{ "declarationAccepted": true, "termsVersion": "savers-business-2026-12" }
```

**Response 200 — live** (`listing.json` → `publish200Live`)

```json
{
  "id": "cmxmj25k10007ntrfrl4dotl1",
  "siteId": 1,
  "kind": "ITEM",
  "name": "Chicken Sandwich",
  "imageUrl": null,
  "categoryKey": "SANDWICHES_WRAPS",
  "referencePriceMinor": 900,
  "saverPriceMinor": 450,
  "currency": "AUD",
  "quantityTotal": 10,
  "sold": 0,
  "reserved": 0,
  "withdrawn": 0,
  "remaining": 10,
  "availableFrom": "2026-11-30T00:00:00.000Z",
  "collectionStart": "2026-11-30T04:00:00.000Z",
  "collectionEnd": "2026-11-30T06:00:00.000Z",
  "status": "LIVE",
  "derivedStatus": "LIVE",
  "pausedReason": null,
  "version": 1,
  "awaitingConfirmation": false,
  "productId": null,
  "recurringRuleId": null,
  "description": "Fresh chicken, salad and mayo on a crusty roll.",
  "foodType": "READY_TO_EAT",
  "allergens": [
    "GLUTEN",
    "EGG"
  ],
  "mayContainAllergens": false,
  "dietary": [],
  "typicalContents": [],
  "storage": "CHILLED",
  "instructions": "Keep chilled. Collect at the front counter.",
  "savingMinor": 450,
  "savingPct": 50,
  "maxPerCustomer": null,
  "batchNumber": null,
  "foodDateType": "USE_BY",
  "foodDate": "2026-12-01",
  "foodDateTime": null,
  "saveAsProduct": false,
  "publishedAt": "2026-11-30T00:00:00.000Z",
  "endedAt": null,
  "warnings": [],
  "createdAt": "2026-12-14T00:21:36.289Z",
  "updatedAt": "2026-12-14T00:21:36.310Z"
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | `SAVERS_DECLARATION_REQUIRED` | `declarationAccepted` not true | Highlight the declaration |
| 400 | `SAVERS_TERMS_REQUIRED` | Old `termsVersion`, or the organisation has not accepted the current terms | Send the user to B00 terms |
| 400 | `SAVERS_INVALID_PRICE`, `SAVERS_DISCOUNT_TOO_LOW`, `SAVERS_INVALID_QUANTITY`, `SAVERS_INVALID_WINDOW`, `SAVERS_WINDOW_AFTER_USE_BY` | Rule failures (incl. the window already over) | Go back to the field on B06 |
| 403 | `SAVERS_NOT_ACTIVATED` | Organisation not active / suspended, or the site isn't selected in B00 | Banner → B00 |
| 403 | `SAVERS_MODULE_OFF` | Savers off at the site | Explain-only upsell |
| 403 | `SAVERS_VIEW_ONLY` | View-only | Hide Publish |
| 409 | `SAVERS_MARKET_NOT_LIVE` | Market not live | "Saveful Savers isn't available here yet" |
| 409 | `SAVERS_PAYOUT_NOT_READY` | Payouts not verified | Banner → B00 payout step |
| 409 | `SAVERS_INSUFFICIENT_STOCK` | Tracked product without enough stock | Show the available stock |
| 409 | — | Not a draft (already published) | Fetch the listing and continue |

---

## BA4 — My Listings, manage, close for today

Screens: B09 My Listings, B10 Manage listing, B10.1 Close for today.

Who for the listing routes is as in BA3. Live counters come from the socket event `listing.updated` (see
[BA5](#realtime-socket-savers-namespace)). Fetch again when a screen regains focus.

### GET /api/v1/savers/listings

- **Query:** `siteId` (optional; without it, every site in reach is included, so send the current site), `tab` =
  `ACTIVE` (default, includes partially sold) | `SCHEDULED` | `PAUSED` | `SOLD_OUT` | `ENDED` (includes `WITHDRAWN`
  and `REMOVED`) | `DRAFT`, `page`, `pageSize` (≤ 100, default 25).
- **Screen:** B09 tabs, a `FlatList` with `onEndReached` (next `page` while `page < totalPages`), and pull to
  refresh. Each card shows `sold` / `reserved` / `remaining` as returned. Use `derivedStatus` for the chip
  (`PARTIALLY_SOLD` = live with some sold). Order: ACTIVE / PAUSED / SOLD_OUT by `collectionEnd` ascending,
  SCHEDULED by `availableFrom`, ENDED newest first, DRAFT last edited first. A row with `awaitingConfirmation: true` is
  a recurring draft to confirm (BA9).

**Response 200 — ACTIVE tab** (`listings-list.json` → `response200Active`)

```json
{
  "rows": [
    {
      "id": "cmxmj26ni000ontrfidtjvurx",
      "siteId": 1,
      "kind": "ITEM",
      "name": "Chicken Sandwich",
      "imageUrl": null,
      "categoryKey": "SANDWICHES_WRAPS",
      "referencePriceMinor": 900,
      "saverPriceMinor": 450,
      "currency": "AUD",
      "quantityTotal": 10,
      "sold": 0,
      "reserved": 0,
      "withdrawn": 0,
      "remaining": 10,
      "availableFrom": "2026-11-30T00:00:00.000Z",
      "collectionStart": "2026-11-30T04:00:00.000Z",
      "collectionEnd": "2026-11-30T06:00:00.000Z",
      "status": "LIVE",
      "derivedStatus": "LIVE",
      "pausedReason": null,
      "version": 1,
      "awaitingConfirmation": false
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 1,
    "total": 2,
    "totalPages": 2
  }
}
```


(Recorded with `pageSize=1`.)

**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 404 | `SAVERS_FORBIDDEN_SITE` | `siteId` out of reach | Generic not-found; reset the site |

### GET /api/v1/savers/listings/:id

- **Screen:** B10. The full listing, plus `sold, reserved, withdrawn, remaining, derivedStatus`, `version` (send it
  back on PATCH), `pausedReason` (`BUSINESS` shows Resume; `ADMIN_SUSPENDED` shows "Contact support" with no Resume;
  `MODULE_OFF` and `STORE_CLOSED` are also possible), `recurringRuleId` and `warnings`. Deep link
  `savefulbusiness://savers/listings/:listingId` opens it.

**Response 200:** no separate fixture. It is the same "listing response" shape as every listing write. See
`listing.json` → `publish200Live` (in BA3 above) or `patch200Published` below.

**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 404 | — | Listing out of reach / deleted (e.g. a skipped recurring draft) | Generic not-found; back to B09 |

### PATCH /api/v1/savers/listings/:id

- **Body:** `version` (required, the one you loaded). A **published** listing accepts only `saverPriceMinor` and
  `quantityTotal`. A **draft** accepts every create field except `siteId, productId, kind` (the same limits as create).
- **Screen:** B10 "Save Changes" (and draft edits in BA3). Lowering the quantity to `details.minimum` makes the listing
  `SOLD_OUT`, and raising it again makes it `LIVE`. Edits to a published listing go through the same checks as
  publish.

**Request**: Example from CONTRACT (not a recorded fixture). Its values match the recorded response below.

```json
{ "saverPriceMinor": 400, "quantityTotal": 12, "version": 1 }
```

**Response 200 — published listing edited** (`listing.json` → `patch200Published`)

```json
{
  "id": "cmxmj26sd000sntrf13ig8lhu",
  "siteId": 1,
  "kind": "ITEM",
  "name": "Chicken Sandwich",
  "imageUrl": null,
  "categoryKey": "SANDWICHES_WRAPS",
  "referencePriceMinor": 900,
  "saverPriceMinor": 400,
  "currency": "AUD",
  "quantityTotal": 12,
  "sold": 0,
  "reserved": 0,
  "withdrawn": 0,
  "remaining": 12,
  "availableFrom": "2026-11-30T00:00:00.000Z",
  "collectionStart": "2026-11-30T04:00:00.000Z",
  "collectionEnd": "2026-11-30T06:00:00.000Z",
  "status": "LIVE",
  "derivedStatus": "LIVE",
  "pausedReason": null,
  "version": 2,
  "awaitingConfirmation": false,
  "productId": null,
  "recurringRuleId": null,
  "description": "Fresh chicken, salad and mayo on a crusty roll.",
  "foodType": "READY_TO_EAT",
  "allergens": [
    "GLUTEN",
    "EGG"
  ],
  "mayContainAllergens": false,
  "dietary": [],
  "typicalContents": [],
  "storage": "CHILLED",
  "instructions": "Keep chilled. Collect at the front counter.",
  "savingMinor": 500,
  "savingPct": 56,
  "maxPerCustomer": null,
  "batchNumber": null,
  "foodDateType": "USE_BY",
  "foodDate": "2026-12-01",
  "foodDateTime": null,
  "saveAsProduct": false,
  "publishedAt": "2026-11-30T00:00:00.000Z",
  "endedAt": null,
  "warnings": [],
  "createdAt": "2026-12-14T00:21:37.885Z",
  "updatedAt": "2026-12-14T00:21:37.914Z"
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 409 | `SAVERS_VERSION_CONFLICT` | Stale `version` (`details.version` = current) | Fetch again and show "This listing changed. Review and try again." |
| 400 | `SAVERS_QTY_BELOW_COMMITTED` | Quantity below sold + reserved + withdrawn (`details.minimum`) | "At least N" |
| 400 | `SAVERS_INVALID_PRICE`, `SAVERS_DISCOUNT_TOO_LOW`, `SAVERS_INVALID_QUANTITY` | Rule failures | Inline on the field |
| 400 / 403 / 409 | `SAVERS_TERMS_REQUIRED`, `SAVERS_NOT_ACTIVATED`, `SAVERS_MODULE_OFF`, `SAVERS_MARKET_NOT_LIVE`, `SAVERS_PAYOUT_NOT_READY` | Same checks as publish (published listings) | As publish |
| 409 | `SAVERS_INSUFFICIENT_STOCK` | Raising the quantity beyond a tracked product's stock | Show the available stock |
| 409 | — | Listing ended | Fetch again |

### POST /api/v1/savers/listings/:id/pause

- **Body:** none. LIVE / SCHEDULED / SOLD_OUT → `PAUSED` (`pausedReason: BUSINESS`). Paid orders stay. Returns the
  listing (`200`). There is no fixture, and the response is the listing response shape.

**Errors:** `403 SAVERS_VIEW_ONLY`; `409` (no code) when the listing is not live, scheduled or sold out → fetch again.

### POST /api/v1/savers/listings/:id/resume

- **Body:** none. `PAUSED` → `LIVE`, `SCHEDULED` or `SOLD_OUT`. It runs the publish checks again, plus the window and
  use-by. Returns the listing (`200`). No fixture.

**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | `SAVERS_INVALID_WINDOW` / `SAVERS_WINDOW_AFTER_USE_BY` | Window over / after use-by | Offer Duplicate or End |
| 400 / 403 / 409 | `SAVERS_TERMS_REQUIRED`, `SAVERS_NOT_ACTIVATED`, `SAVERS_MODULE_OFF`, `SAVERS_MARKET_NOT_LIVE`, `SAVERS_PAYOUT_NOT_READY` | Publish checks | As publish |
| 403 | — | Paused by Saveful (`ADMIN_SUSPENDED`) | "Contact support" |
| 409 | — | Not paused | Fetch again |

### POST /api/v1/savers/listings/:id/withdraw-unsold

- **Body:** none. `withdrawn` takes every unsold, unreserved unit, and `quantityTotal` stays the same. The listing
  becomes `WITHDRAWN` when nothing was sold or reserved, otherwise `ENDED`. Existing orders are unaffected. Returns the
  listing (`200`). No fixture.

**Errors:** `403 SAVERS_VIEW_ONLY`; `409` (no code) already ended.

### POST /api/v1/savers/listings/:id/duplicate

- **Body:** none. Returns `201` with a **new DRAFT** copy (listing response shape). Open B06 for it so the user sets
  new times before publishing. No fixture.

**Errors:** `403 SAVERS_VIEW_ONLY`; `404` not found.

### GET /api/v1/savers/sites/:siteId/close-preview

- **Who (B10.1):** SITE_ADMIN or above at the site: owner / ORG_ADMIN, Enterprise Super/Group/Cluster/Site Admin, or
  site role SITE_ADMIN. STAFF get `403` (hide "Close for today" for them).
- **Screen:** B10.1 lists `ordersToRefund` (short ref, lines, `grossMinor` refunded to the customer) and
  `listingsToPause`, and shows `feeChargedToBusinessMinorEstimate` in red with "When your business cancels, the
  payment processing fee on each refund is charged to you". "Today" is the site's local date. After a close, both
  lists are empty.

**Response 200** (`close-preview.json` → `response200`)

```json
{
  "ordersToRefund": [
    {
      "orderId": "cmxmj2yc40003ntrfmh59cezr",
      "reference": "SV-N9ZEZ1",
      "shortRef": "#ZEZ1",
      "lines": [
        {
          "name": "Bakery Bag",
          "quantity": 1
        }
      ],
      "grossMinor": 600
    },
    {
      "orderId": "cmxmj2yd10005ntrfgoabnd82",
      "reference": "SV-RS39XN",
      "shortRef": "#39XN",
      "lines": [
        {
          "name": "Bakery Bag",
          "quantity": 2
        }
      ],
      "grossMinor": 1200
    }
  ],
  "listingsToPause": [
    {
      "id": "cmxmj2yb50000ntrfvo3q81m4",
      "name": "Bakery Bag"
    },
    {
      "id": "cmxmj2yba0001ntrf86u393ob",
      "name": "Late Bag"
    }
  ],
  "feeChargedToBusinessMinorEstimate": 92
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 403 | — | STAFF | Hide the action |
| 403 | `SAVERS_VIEW_ONLY` | View-only | Hide the action |
| 404 | `SAVERS_FORBIDDEN_SITE` | Site out of reach | Generic not-found |

### POST /api/v1/savers/sites/:siteId/close-today

- **Who:** as close-preview.
- **Headers:** `Idempotency-Key` **required** (uuid; `400` without it). Create one per confirm tap and send it again
  on retry.
- **Body:** `reason` = `CLOSING_EARLY` | `RAN_OUT` | `EMERGENCY` | `OTHER` (required, from the reason chips), `note`
  optional, ≤ 500 characters, never shown to customers.
- **Screen:** confirm → a success screen with `refundedOrders` (and `pausedListings`). It runs once per site and
  local day: a repeat with any key returns the first result and changes nothing. Listings are paused with
  `pausedReason: STORE_CLOSED` (scheduled ones are withdrawn) and never resume on their own. The socket then sends
  `order.cancelled { by: "BUSINESS" }` for each order, plus `listing.updated`. There is no push to the business.

**Request**: Example from CONTRACT (not a recorded fixture) (handoff `api/S9.md`)

```json
{ "reason": "CLOSING_EARLY", "note": "Oven broke" }
```

**Response 200** (`close-today.json` → `response200`)

```json
{
  "refundedOrders": 2,
  "pausedListings": 2
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | — | Missing `reason` / bad `Idempotency-Key` | Client bug; generic error |
| 403 | — / `SAVERS_VIEW_ONLY` | STAFF / view-only | Hide the action |
| 404 | `SAVERS_FORBIDDEN_SITE` | Site out of reach | Generic not-found |

---

## BA5 — Collections & handover + realtime

Screens: B11 Collections, B11.1 After collection window, B12 Preparation summary, B13 Verify code, B14 Confirm
handover, B15 Collection complete.

**Who:** any business user with the site in reach (BA5: SITE_ADMIN and STAFF verify and hand over). View-only gets
`403 SAVERS_VIEW_ONLY` on writes, and a site out of reach gets `404 SAVERS_FORBIDDEN_SITE`. No response contains
customer names or contact details: show `shortRef` and lines only. Never cached.

### GET /api/v1/savers/collections

- **Query:** `siteId` (required), `date=YYYY-MM-DD` (the site's local date, default today there).
- **Screen:** B11 sections. "Just collected" is `justCollected` (collected in the last 30 min, with `method`
  `CONSUMER_SWIPE` | `RETAILER_CODE`). "Awaiting" is `awaiting` grouped by window: an order stays there only while it
  can still be collected. "After window" is `afterWindow.inGrace` (countdown to `graceEndsAt`) and
  `afterWindow.noShows`. The header uses `counts.awaitingOrders` and `counts.itemsToPrepare`. Times are in
  `siteTimezone`. While focused, poll every 15 s and also listen to the socket.

**Response 200** (`collections-view.json` → `response200`)

```json
{
  "siteTimezone": "Australia/Melbourne",
  "justCollected": [],
  "awaiting": [
    {
      "windowStart": "2026-11-30T04:00:00.000Z",
      "windowEnd": "2026-11-30T06:00:00.000Z",
      "orders": [
        {
          "orderId": "cmxmj2cjb0002ntrftz5avsg3",
          "shortRef": "#SSAT",
          "lines": [
            {
              "name": "Bakery Bag",
              "quantity": 2
            }
          ],
          "paymentStatus": "PAID",
          "giftOrNominee": false
        },
        {
          "orderId": "cmxmj2ckj0004ntrfvvvl48a6",
          "shortRef": "#SCQ8",
          "lines": [
            {
              "name": "Bakery Bag",
              "quantity": 1
            }
          ],
          "paymentStatus": "PAID",
          "giftOrNominee": false
        }
      ]
    },
    {
      "windowStart": "2026-11-30T06:00:00.000Z",
      "windowEnd": "2026-11-30T07:00:00.000Z",
      "orders": [
        {
          "orderId": "cmxmj2cla0006ntrfhiyt06k6",
          "shortRef": "#8A6B",
          "lines": [
            {
              "name": "Bread Bag",
              "quantity": 3
            }
          ],
          "paymentStatus": "PAID",
          "giftOrNominee": false
        }
      ]
    }
  ],
  "afterWindow": {
    "inGrace": [],
    "noShows": []
  },
  "counts": {
    "awaitingOrders": 3,
    "itemsToPrepare": 6
  }
}
```


Shapes of the arrays that are empty in this fixture (CONTRACT B.5):
`justCollected[]: { orderId, shortRef, lines, collectedAt, method }`,
`inGrace[]: { orderId, shortRef, lines, graceEndsAt }`, `noShows[]: { orderId, shortRef, lines }`.

**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | — | Missing `siteId` / bad `date` | Generic error |
| 404 | `SAVERS_FORBIDDEN_SITE` | Site out of reach | Generic not-found |

### GET /api/v1/savers/collections/preparation

- **Query:** `siteId` (required), `date` (optional, as above).
- **Screen:** B12 totals (`orders`, `items`) and per window the `items` count and `products: [{ name, quantity }]`.

**Response 200** (`collections-preparation.json` → `response200`)

```json
{
  "orders": 3,
  "items": 6,
  "windows": [
    {
      "windowStart": "2026-11-30T04:00:00.000Z",
      "windowEnd": "2026-11-30T06:00:00.000Z",
      "items": 3,
      "products": [
        {
          "name": "Bakery Bag",
          "quantity": 3
        }
      ]
    },
    {
      "windowStart": "2026-11-30T06:00:00.000Z",
      "windowEnd": "2026-11-30T07:00:00.000Z",
      "items": 3,
      "products": [
        {
          "name": "Bread Bag",
          "quantity": 3
        }
      ]
    }
  ]
}
```


**Errors:** as `GET /savers/collections`.

### POST /api/v1/savers/collections/verify-code

- **Body:** `siteId` (int), `code` (exactly 6 digits).
- **Screen:** B13 6-digit input → on `200` open B14 with the order summary. Verifying never collects the order.

**Request**: Example from CONTRACT (not a recorded fixture) (handoff `api/S8.md`)

```json
{ "siteId": 12, "code": "482761" }
```

**Response 200** (`collections-verify-code.json` → `response200`)

```json
{
  "orderId": "cmxmj2ctl000intrfwlblikiq",
  "shortRef": "#YA6F",
  "lines": [
    {
      "name": "Bakery Bag",
      "quantity": 1
    }
  ],
  "paymentStatus": "PAID",
  "giftOrNominee": false,
  "collectionStart": "2026-11-30T04:00:00.000Z",
  "collectionEnd": "2026-11-30T06:00:00.000Z",
  "lateUntil": null
}
```

**Response 400 — invalid code** (`collections-verify-code.json` → `response400Invalid`)

```json
{
  "statusCode": 400,
  "code": "SAVERS_CODE_INVALID",
  "message": "This code is not valid."
}
```

**Response 409 — already collected** (`collections-verify-code.json` → `response409AlreadyCollected`)

```json
{
  "statusCode": 409,
  "code": "SAVERS_ALREADY_COLLECTED",
  "message": "This order has already been collected.",
  "details": {
    "collectedAt": "2026-11-30T04:30:00.000Z",
    "method": "RETAILER_CODE"
  }
}
```

**Response 429 — code entry locked** (`collections-verify-code.json` → `response429Locked`)

```json
{
  "statusCode": 429,
  "code": "SAVERS_CODE_LOCKED",
  "message": "Too many wrong codes. Try again later.",
  "details": {
    "lockedUntil": "2026-11-30T04:45:00.000Z"
  }
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | `SAVERS_CODE_INVALID` | No live order with this code | "This code is not valid." |
| 400 | `SAVERS_CODE_WRONG_SITE` | A live code for another site of the same business | Wrong-site message |
| 429 | `SAVERS_CODE_LOCKED` | 5 invalid / wrong-site codes in 10 min lock the site's code entry for 15 min (`details.lockedUntil`) | Lock message with the time |
| 409 | `SAVERS_ALREADY_COLLECTED` | Already collected (`details.collectedAt`, `details.method`) | Its own status message |
| 409 | `SAVERS_ORDER_CANCELLED` | Order cancelled | Its own status message |
| 409 | `SAVERS_ORDER_REFUNDED` | Order refunded | Its own status message |
| 409 | `SAVERS_NO_SHOW_FINAL` | Marked no-show | Its own status message |
| 409 | `SAVERS_NOT_IN_WINDOW` | Before the window, or after window end / late time (`details.collectionStart`, `collectionEnd`, `lateUntil`) | Its own status message |

### POST /api/v1/savers/orders/:orderId/handover

- **Headers:** `Idempotency-Key` **required** (uuid). Create one per "Hand over food" tap and send it again on
  retry. A retry returns the same `200`.
- **Body:** `siteId`. `:orderId` is the order public id from verify-code or the list. No verify is needed first.
- **Screen:** B14 "Hand over food" → B15 Collection complete. Method `RETAILER_CODE`: the food recipient is asked in
  their app to confirm they received it.

**Request**: Example from CONTRACT (not a recorded fixture) (handoff `api/S8.md`)

```json
{ "siteId": 12 }
```

**Response 200** (`collections-handover.json` → `response200`)

```json
{
  "status": "COLLECTED",
  "collectedAt": "2026-11-30T04:30:00.000Z"
}
```

**Response 409 — already collected** (`collections-handover.json` → `response409AlreadyCollected`)

```json
{
  "statusCode": 409,
  "code": "SAVERS_ALREADY_COLLECTED",
  "message": "This order has already been collected.",
  "details": {
    "collectedAt": "2026-11-30T04:30:00.000Z",
    "method": "RETAILER_CODE"
  }
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | — | Missing / bad `Idempotency-Key` | Client bug |
| 409 | `SAVERS_ALREADY_COLLECTED`, `SAVERS_ORDER_CANCELLED`, `SAVERS_ORDER_REFUNDED`, `SAVERS_NO_SHOW_FINAL`, `SAVERS_NOT_IN_WINDOW` | Order not collectable now (C.4 state errors) | The matching status message; fetch B11 again |
| 404 | `SAVERS_FORBIDDEN_SITE` | Order of another site | Generic not-found |

### POST /api/v1/savers/orders/:orderId/allow-late

- **Body:** `minutes` = `15` | `30` | `60`.
- **Screen:** B11.1 "Allow late collection". `lateUntil` is the later of now and window end + minutes. It only
  extends: an order already allowed that late returns its current `lateUntil`. Marking a no-show happens
  automatically on the server (window end or late time + the market grace, AU 30 min). The UI only shows the grace
  and final states.

**Request**: Example from CONTRACT (not a recorded fixture)

```json
{ "minutes": 30 }
```

**Response 200** (`collections-allow-late.json` → `response200`)

```json
{
  "orderId": "cmxmj2e3h001qntrf0vbyijgl",
  "lateUntil": "2026-11-30T06:25:00.000Z"
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | — | `minutes` not 15/30/60 | Client bug |
| 409 | `SAVERS_NO_SHOW_FINAL`, `SAVERS_ALREADY_COLLECTED`, `SAVERS_ORDER_CANCELLED`, `SAVERS_ORDER_REFUNDED` | Order not awaiting collection | Status message; fetch again |

### Realtime (socket `/savers` namespace)

- **Connect:** socket.io v4, `io('https://s4b.saveful.app/savers', { auth: { token: businessJwt }, transports:
  ['websocket'] })`. Use the API host **without** `/api/v1`, path `/socket.io`. The server can also read an
  `Authorization: Bearer` header. With no token, a bad or expired one, or Savers off, the server emits
  `error { message: "Unauthorized" }` and disconnects. When the token expires, it disconnects too: reconnect with a
  fresh token.
- **Subscribe:** `socket.emitWithAck('subscribe', { siteId })` → ack `{ ok: true }`, or
  `{ ok: false, code: "SAVERS_FORBIDDEN_SITE" }`. Subscribe again after **every** (re)connect, because rooms are not
  restored. `unsubscribe { siteId }` → `{ ok: true }`. One socket can watch several sites.
- **Events** (sent after the change is committed; each carries `siteId`, no consumer details). Delivery is best
  effort, so keep the 15 s poll on B11. Re-fetching the screen is safer than patching it from the event alone.

| Event | Payload | When | Screen action |
|---|---|---|---|
| `order.created` | `{ siteId, orderId, shortRef }` | An order was paid | Fetch B11 / counts again |
| `order.collected` | `{ siteId, orderId, shortRef, lines, collectedAt, method }` | Collected (staff handover or consumer swipe `CONSUMER_SWIPE`) | Move it to Just collected; fetch again |
| `order.no_show` | `{ siteId, orderId, shortRef, lines }` | Marked no-show | Move it to No-shows; fetch again |
| `order.cancelled` | `{ siteId, orderId, shortRef, by: CONSUMER\|BUSINESS\|ADMIN }` | Cancelled (incl. close-today, recall) | Remove it from B11; fetch counts again |
| `listing.updated` | `{ siteId, listingId, sold, reserved, remaining, status }` | Every stock change | Update B09 / B10 counters |

**Subscribe ack — ok** (`socket-events.json` → `subscribeAckOk`)

```json
{
  "ok": true
}
```

**Subscribe ack — forbidden** (`socket-events.json` → `subscribeAckForbidden`)

```json
{
  "ok": false,
  "code": "SAVERS_FORBIDDEN_SITE"
}
```

**Event `order.created`** (`socket-events.json` → `order.created`)

```json
{
  "orderId": "cmxmj44zc0004efrf5yxzliw1",
  "siteId": 1,
  "shortRef": "#Q6JX"
}
```

**Event `order.collected`** (`socket-events.json` → `order.collected`)

```json
{
  "orderId": "cmxmj44zc0004efrf5yxzliw1",
  "siteId": 1,
  "shortRef": "#Q6JX",
  "lines": [
    {
      "name": "Bakery Bag",
      "quantity": 1
    }
  ],
  "collectedAt": "2026-11-30T04:30:00.000Z",
  "method": "CONSUMER_SWIPE"
}
```

**Event `order.no_show`** (`socket-events.json` → `order.no_show`)

```json
{
  "orderId": "cmxmj454d0007efrfl71sd1cw",
  "siteId": 1,
  "shortRef": "#ZBJ7",
  "lines": [
    {
      "name": "Bakery Bag",
      "quantity": 1
    }
  ]
}
```

**Event `order.cancelled`** (`socket-events.json` → `order.cancelled`)

```json
{
  "siteId": 1,
  "orderId": "cmxmj457g000aefrf1yvkhqch",
  "shortRef": "#5X7G",
  "by": "CONSUMER"
}
```

**Event `listing.updated`** (`socket-events.json` → `listing.updated`)

```json
{
  "siteId": 1,
  "listingId": "cmxmj44wq0003efrf3zfcosd5",
  "sold": 0,
  "reserved": 1,
  "remaining": 9,
  "status": "LIVE"
}
```


---

## BA6 — Remaining food, donate, issues, recalls

Screens: B16 Remaining food (from B10 "End"), B24 Customer issues, the Recall sheet (B10 menu).

**Units for B16 actions.** `remaining` units are used first. No-show units (from orders marked no-show) join only if
the user ticks "I have checked it is still available and safe" (show the tick when `noShowUnits > 0`) and you send
`noShowUnitsConfirmed: true`. Food of paid orders still to be collected is never offered. Who for B16 is as for
listings (BA3), and view-only gets `403 SAVERS_VIEW_ONLY`.

### GET /api/v1/savers/listings/:id/remaining

- **Screen:** opening B16. `eligibleForRelist` (the window has ended and there is food left) shows or disables "List
  again on Savers". `eligibleForDonate` (food left and Saveful Connect on for the site) does the same for "Donate now",
  and when Connect is off it shows the existing Connect upsell. Both are false for a draft or a listing Saveful
  removed.

**Response 200** (`listing-remaining.json` → `response200`)

```json
{
  "remaining": 7,
  "eligibleForRelist": true,
  "eligibleForDonate": true,
  "noShowUnits": 1
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 404 | — | Listing out of reach | Generic not-found |

### POST /api/v1/savers/listings/:id/relist

- **Body:** `referencePriceMinor`, `saverPriceMinor`, `quantityTotal` (1–999), `availableFrom?` (null = now),
  `collectionStart`, `collectionEnd` (≤ 24 h), `foodDateType`, `foodDate?`, `foodDateTime?`,
  `declarationAccepted` (a fresh declaration, unticked by default), `termsVersion`, `noShowUnitsConfirmed?`.
  The food details are copied from the ended listing on the server and cannot change.
- **Headers:** no Idempotency-Key. Disable the button while the request runs, because a double tap makes two
  listings.
- **Screen:** "List again on Savers" → B06A / B06C prefilled from the ended listing → `201` with the **new** listing
  (`LIVE`, or `SCHEDULED` with a later `availableFrom`). Open its B10. The old listing's `remaining` drops by
  `quantityTotal`.

**Request**: Example from CONTRACT (not a recorded fixture) (handoff `api/S11.md`)

```json
{ "referencePriceMinor": 1800, "saverPriceMinor": 500, "quantityTotal": 8, "availableFrom": null,
  "collectionStart": "2026-11-30T08:00:00Z", "collectionEnd": "2026-11-30T09:00:00Z",
  "foodDateType": "BEST_BEFORE", "foodDate": "2026-12-02", "foodDateTime": null,
  "declarationAccepted": true, "termsVersion": "savers-business-2026-12", "noShowUnitsConfirmed": true }
```

**Response 201 — new listing** (`listing-relist.json` → `response201`)

```json
{
  "id": "cmxmj30ik0005ntrf5ii3xdwd",
  "siteId": 1,
  "kind": "BAG",
  "name": "Bakery Bag",
  "imageUrl": null,
  "categoryKey": "BAKERY",
  "referencePriceMinor": 1800,
  "saverPriceMinor": 500,
  "currency": "AUD",
  "quantityTotal": 8,
  "sold": 0,
  "reserved": 0,
  "withdrawn": 0,
  "remaining": 8,
  "availableFrom": "2026-11-30T06:31:00.000Z",
  "collectionStart": "2026-11-30T08:00:00.000Z",
  "collectionEnd": "2026-11-30T09:00:00.000Z",
  "status": "LIVE",
  "derivedStatus": "LIVE",
  "pausedReason": null,
  "version": 1,
  "awaitingConfirmation": false,
  "productId": null,
  "recurringRuleId": null,
  "description": "A mix of today’s bakery items.",
  "foodType": "READY_TO_EAT",
  "allergens": [
    "GLUTEN"
  ],
  "mayContainAllergens": false,
  "dietary": [],
  "typicalContents": [],
  "storage": "AMBIENT",
  "instructions": null,
  "savingMinor": 1300,
  "savingPct": 72,
  "maxPerCustomer": null,
  "batchNumber": null,
  "foodDateType": "BEST_BEFORE",
  "foodDate": "2026-12-02",
  "foodDateTime": null,
  "saveAsProduct": false,
  "publishedAt": "2026-11-30T06:31:00.000Z",
  "endedAt": null,
  "warnings": [],
  "createdAt": "2026-12-14T00:22:16.412Z",
  "updatedAt": "2026-12-14T00:22:16.412Z"
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | `SAVERS_DECLARATION_REQUIRED` / `SAVERS_TERMS_REQUIRED` | Declaration not ticked / old terms | As publish |
| 400 | `SAVERS_INVALID_PRICE`, `SAVERS_DISCOUNT_TOO_LOW`, `SAVERS_INVALID_QUANTITY`, `SAVERS_INVALID_WINDOW`, `SAVERS_WINDOW_AFTER_USE_BY` | Rule failures (incl. a window already over) | Inline on the field |
| 403 | `SAVERS_NOT_ACTIVATED`, `SAVERS_MODULE_OFF`, `SAVERS_VIEW_ONLY` | As publish | As publish |
| 409 | `SAVERS_REMAINING_NOT_ELIGIBLE` | Window not ended yet (`details.collectionEnd`), or a draft / removed listing | "You can list this again once the collection window has ended." |
| 409 | `SAVERS_INSUFFICIENT_STOCK` | `quantityTotal` > what is left (`details.available`) | "Only N left." Fetch remaining again |
| 409 | `SAVERS_MARKET_NOT_LIVE`, `SAVERS_PAYOUT_NOT_READY` | As publish | As publish |

### POST /api/v1/savers/listings/:id/donate

- **Headers:** `Idempotency-Key` **required** (uuid; `400` without it). Create one per sheet submit and send it
  again on retry. The same key returns the same `{ foodListingId }`.
- **Body:** `units` (1–999). `weightKg` (0.001–100000 kg, 3 decimals) is optional when the food is a saved product
  with a net weight (the server uses units × net weight), and otherwise required. `pickupFrom` and `pickupBy` are UTC
  instants: `pickupBy` is after `pickupFrom`, in the future, and not after a use-by. `declarationAccepted` is the
  R-CON-01 confirmation (unticked by default). `noShowUnitsConfirmed?` is optional.
- **Screen:** the B16 "Donate now" Savers sheet. Saveful Connect must be on for the site, otherwise show the
  existing Connect upsell. The result is a real Saveful Connect listing that shows in the existing Connect screens.
  The Savers listing keeps running with fewer units (`SOLD_OUT` at 0).

**Request**: Example from CONTRACT (not a recorded fixture) (handoff `api/S11.md`)

```json
{ "units": 3, "weightKg": 1.5, "pickupFrom": "2026-11-30T06:00:00Z", "pickupBy": "2026-11-30T08:00:00Z",
  "declarationAccepted": true, "noShowUnitsConfirmed": false }
```

**Response 201** (`listing-donate.json` → `response201`)

```json
{
  "foodListingId": 1
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | — | Missing key, `units` < 1, bad times, no weight and no known net weight, site has no location | Inline error |
| 400 | `SAVERS_DECLARATION_REQUIRED` | Tick missing | Highlight the tick |
| 400 | `SAVERS_INVALID_WINDOW` / `SAVERS_WINDOW_AFTER_USE_BY` | Pickup ends before it starts or is in the past / after the use-by | Inline on the pickup window |
| 403 | `SAVERS_MODULE_OFF` (`details.module = "CONNECT"`) | Saveful Connect off for the site | Existing Connect upsell |
| 409 | `SAVERS_INSUFFICIENT_STOCK` | Fewer units left than asked (`details.available`) | "Only N left." Fetch remaining again |
| 409 | `SAVERS_REMAINING_NOT_ELIGIBLE` | Draft or removed listing | Close the sheet |

### POST /api/v1/savers/listings/:id/close

- **Body:** `outcome` = `DISCARDED` ("Thrown away") | `WITHDRAWN_TO_RETAIL` ("Back on the shelf") | `OTHER`
  ("Other"; take the chip copy from the design), `note?` (≤ 500), `noShowUnitsConfirmed?`.
- **Screen:** "No Longer Available". Returns the listing with `remaining: 0`. If it was still open, it is now `ENDED`
  (something sold) or `WITHDRAWN`.

**Request**: Example from CONTRACT (not a recorded fixture) (handoff `api/S11.md`)

```json
{ "outcome": "DISCARDED", "note": "Dropped on the floor", "noShowUnitsConfirmed": false }
```

**Response 200** (`listing-close.json` → `response200`)

```json
{
  "id": "cmxmj30m50006ntrfbd2tohre",
  "siteId": 1,
  "kind": "BAG",
  "name": "Bakery Bag",
  "imageUrl": null,
  "categoryKey": "BAKERY",
  "referencePriceMinor": 1800,
  "saverPriceMinor": 600,
  "currency": "AUD",
  "quantityTotal": 5,
  "sold": 0,
  "reserved": 0,
  "withdrawn": 5,
  "remaining": 0,
  "availableFrom": "2026-11-29T22:00:00.000Z",
  "collectionStart": "2026-11-30T04:00:00.000Z",
  "collectionEnd": "2026-11-30T06:00:00.000Z",
  "status": "WITHDRAWN",
  "derivedStatus": "WITHDRAWN",
  "pausedReason": null,
  "version": 1,
  "awaitingConfirmation": false,
  "productId": null,
  "recurringRuleId": null,
  "description": "A mix of today’s bakery items.",
  "foodType": "READY_TO_EAT",
  "allergens": [
    "GLUTEN"
  ],
  "mayContainAllergens": false,
  "dietary": [],
  "typicalContents": [],
  "storage": "AMBIENT",
  "instructions": null,
  "savingMinor": 1200,
  "savingPct": 67,
  "maxPerCustomer": null,
  "batchNumber": null,
  "foodDateType": "BEST_BEFORE",
  "foodDate": "2026-12-02",
  "foodDateTime": null,
  "saveAsProduct": false,
  "publishedAt": "2026-11-29T22:00:00.000Z",
  "endedAt": "2026-11-30T00:00:00.000Z",
  "warnings": [],
  "createdAt": "2026-12-14T00:22:16.541Z",
  "updatedAt": "2026-12-14T00:22:16.552Z"
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | — | Unknown `outcome` | Client bug |
| 409 | `SAVERS_INSUFFICIENT_STOCK` | Nothing left (`details.available: 0`) | Fetch again (someone else already moved it on) |
| 409 | `SAVERS_REMAINING_NOT_ELIGIBLE` | Draft or removed listing | Fetch again |

### GET /api/v1/savers/issues

- **Who (B24 and recall):** SITE_ADMIN or above at the issue's site. STAFF get `403`. The view-only Enterprise Admin
  reads but cannot reply, accept or recall.
- **Query:** `status=OPEN|RESOLVED` (OPEN = every unresolved status; without it, all issues are returned), `siteId`,
  `page`, `pageSize` (≤ 100, default 25). Newest first.
- **Screen:** B24 OPEN / RESOLVED tabs. The card shows `orderShortRef`, lines, `reason` (`NOT_AS_DESCRIBED`,
  `MISSING_ITEMS`, `QUALITY_OR_SAFETY`, `SHOP_CLOSED_OR_NOT_FOUND`, `OTHER`), `details`, the `photoUrls` viewer and
  `proposedRefundMinor`. The `photoUrls` expire after 15 minutes, so fetch the list again to view them later.
  Actions by `status`: `OPEN` → Send reply. `AWAITING_BUSINESS` (Saveful proposed `proposedRefundMinor`) → Accept
  refund or Send reply. `AWAITING_ADMIN` → "Waiting for Saveful", with no actions. `RESOLVED` → read only.
  svforb has **no single-issue GET**, so for the push deep link `savers/issues/:issueId`, find the issue in this list.

**Response 200** (`issues-list.json` → `response200`)

```json
{
  "rows": [
    {
      "id": "cmxmj2tc90003ntrffvz1ibia",
      "orderId": "cmxmj2tay0001ntrfk1fltoc1",
      "orderShortRef": "#7MSV",
      "siteId": 1,
      "lines": [
        {
          "name": "Bakery Bag",
          "quantity": 2
        }
      ],
      "reason": "MISSING_ITEMS",
      "details": "Only two rolls in the bag.",
      "photoUrls": [
        "https://test-bucket.s3.test.amazonaws.com/savers/issues/58801ca6b7c80391e997068617a67051/test-1.jpg?X-Amz-Signature=get"
      ],
      "reportedAt": "2026-11-30T00:00:00.000Z",
      "proposedRefundMinor": null,
      "currency": "AUD",
      "status": "OPEN",
      "businessReply": null,
      "businessRepliedAt": null,
      "businessAcceptedAt": null
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 25,
    "total": 1,
    "totalPages": 1
  }
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 403 | — | STAFF | Hide B24 for staff |
| 404 | `SAVERS_FORBIDDEN_SITE` / — | Site out of reach | Generic not-found |

### POST /api/v1/savers/issues/:id/reply

- **Body:** `message` (1–1000 characters). Allowed while the issue is `OPEN` or `AWAITING_BUSINESS`, and it moves
  the issue to `AWAITING_ADMIN`. Returns the issue row. There is no Idempotency-Key.

**Request**: Example from CONTRACT (not a recorded fixture). The text matches the recorded reply below.

```json
{ "message": "Sorry, we will check the packing." }
```

**Response 200** (`issue-reply.json` → `response200`)

```json
{
  "id": "cmxmj2tc90003ntrffvz1ibia",
  "orderId": "cmxmj2tay0001ntrfk1fltoc1",
  "orderShortRef": "#7MSV",
  "siteId": 1,
  "lines": [
    {
      "name": "Bakery Bag",
      "quantity": 2
    }
  ],
  "reason": "MISSING_ITEMS",
  "details": "Only two rolls in the bag.",
  "photoUrls": [
    "https://test-bucket.s3.test.amazonaws.com/savers/issues/58801ca6b7c80391e997068617a67051/test-1.jpg?X-Amz-Signature=get"
  ],
  "reportedAt": "2026-11-30T00:00:00.000Z",
  "proposedRefundMinor": null,
  "currency": "AUD",
  "status": "AWAITING_ADMIN",
  "businessReply": "Sorry, we will check the packing.",
  "businessRepliedAt": "2026-11-30T00:00:00.000Z",
  "businessAcceptedAt": null
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | — | Empty or > 1000 characters | Inline |
| 403 | `SAVERS_VIEW_ONLY` / — | View-only / STAFF | Hide Reply |
| 409 | `SAVERS_ISSUE_NOT_ACTIONABLE` | Waiting for Saveful, or resolved | Fetch the list again |

### POST /api/v1/savers/issues/:id/accept-refund

- **Body:** none. Allowed only when the issue is `AWAITING_BUSINESS` with `proposedRefundMinor` set, and it moves the
  issue to `AWAITING_ADMIN` with `businessAcceptedAt`. A repeat returns the issue again. Saveful pays the refund when
  it resolves the issue.
- **Screen:** Accept refund → confirm modal → call → update the card.

**Response 200** (`issue-accept-refund.json` → `response200`)

```json
{
  "id": "cmxmj2tc90003ntrffvz1ibia",
  "orderId": "cmxmj2tay0001ntrfk1fltoc1",
  "orderShortRef": "#7MSV",
  "siteId": 1,
  "lines": [
    {
      "name": "Bakery Bag",
      "quantity": 2
    }
  ],
  "reason": "MISSING_ITEMS",
  "details": "Only two rolls in the bag.",
  "photoUrls": [
    "https://test-bucket.s3.test.amazonaws.com/savers/issues/58801ca6b7c80391e997068617a67051/test-1.jpg?X-Amz-Signature=get"
  ],
  "reportedAt": "2026-11-30T00:00:00.000Z",
  "proposedRefundMinor": 600,
  "currency": "AUD",
  "status": "AWAITING_ADMIN",
  "businessReply": "Sorry, we will check the packing.",
  "businessRepliedAt": "2026-11-30T00:00:00.000Z",
  "businessAcceptedAt": "2026-11-30T00:00:00.000Z"
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 403 | `SAVERS_VIEW_ONLY` / — | View-only / STAFF | Hide Accept |
| 409 | `SAVERS_ISSUE_NOT_ACTIONABLE` | No proposal, or resolved | Fetch the list again |

### POST /api/v1/savers/recalls

- **Who:** SITE_ADMIN or above. It covers the sites the caller manages. STAFF get `403`, and view-only gets
  `403 SAVERS_VIEW_ONLY`.
- **Body:** `batchNumber` (1–100), `productId?` (product public id, ≤ 100), `reason` (≤ 500, must not be blank),
  `instructions` (1–1000).
- **Headers:** no Idempotency-Key. A repeat removes nothing more but **alerts buyers again**, so guard double taps.
- **Screen:** confirm first: the recall takes the batch's listings off sale, refunds orders not yet collected and
  alerts every buyer. The result shows `affectedOrders`, `removedListings` and `cancelledOrders`.

**Request**: Example from CONTRACT (not a recorded fixture)

```json
{ "batchNumber": "<batch number>", "productId": "<product public id, optional>", "reason": "<reason>", "instructions": "<what customers should do>" }
```

**Response 200** (`recall.json` → `response200`)

```json
{
  "recallId": "cmxmj2tx2000sntrfmc0zcozr",
  "affectedOrders": 2,
  "removedListings": 1,
  "cancelledOrders": 1
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | `SAVERS_REASON_REQUIRED` | Blank `reason` | Inline on reason |
| 403 | `SAVERS_VIEW_ONLY` / — | View-only / STAFF | Hide Recall |
| 404 | — | Unknown `productId` | Inline on product |

---

## BA7 — Savers Insights & payments

Screens: B17 overview, B18 sales activity, B19 bags vs items, B20 top sellers, B21 customers, B22 payments, B23 food
donated, plus the "Saveful Savers" section on the existing MFC impact screen.

**Who:** SITE_ADMIN or above (their sites), head office (all sites), and the view-only Enterprise Admin (its reach).
**STAFF → 403** on every insight and payment route, so do not show the Savers segment to staff. These routes only
read, so there is no Idempotency-Key.

**Common query (every route below):** `siteId=all|<id>`, `from` and `to` = `YYYY-MM-DD` site-local dates,
inclusive. The default is the 1st of this month → today, at most 366 days ("This month" = no dates; "Nov 2026" =
`from=2026-11-01&to=2026-11-30`). `kind=BAG|ITEM|ALL`, `categoryKey`, `state` (AU state). `groupId`, `clusterId` and
`territoryId` are for enterprise organisations only (otherwise `400 SAVERS_ENTERPRISE_ONLY`). `prior=true` adds a
`prior` block on `overview`, `customers`, `payments` and `donations` (PB1). Percentages are whole numbers. The app
does no sums.

**Errors (all BA7 routes)**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | — | Bad date, `from` after `to`, > 366 days, bad `siteId`/`kind`/`status`, `pageSize` > 100 | Keep the previous period; generic error |
| 400 | `SAVERS_ENTERPRISE_ONLY` | Group/cluster/territory filter on a non-enterprise organisation | Hide those filters |
| 403 | — | STAFF | Don't show Savers insights to staff |
| 404 | `SAVERS_FORBIDDEN_SITE` | `siteId` out of reach | Reset the site picker to "All sites" |
| 404 | — | Another organisation's group/cluster/territory id | Reset the filter |

### GET /api/v1/savers/insights/overview

- **Screen:** B17 rows. "Sales Activity" = `soldUnits`, `sellThroughPct`. "Top Sellers" = the first 2 of `topSellers`.
  "Customer Insights" = `uniqueBuyers`, `repeatPct`. "Payments" = `netEarningsMinor`. "Food Donated" = `donatedKg`.
  With `prior=true`, show the difference ("+$… vs prior period") from `prior`.

**Response 200** (`insights-overview.json` → `response200`)

```json
{
  "salesMinor": 48000,
  "retailValueSoldMinor": 144000,
  "soldUnits": 80,
  "listedUnits": 100,
  "sellThroughPct": 80,
  "bagsSold": 40,
  "itemsSold": 40,
  "topSellers": [
    "Daily Fresh Bag",
    "Chicken Sandwich"
  ],
  "uniqueBuyers": 60,
  "repeatPct": 40,
  "netEarningsMinor": 36800,
  "donatedKg": 14
}
```

(trimmed `topSellers`: 3 rows in the fixture)


(`topSellers` holds up to 3 names. The fixture has 3: the third is `"Bakery Bag"`.)

**Response 200 — with `prior=true`** (`insights-overview-prior.json` → `response200`)

```json
{
  "salesMinor": 48000,
  "retailValueSoldMinor": 144000,
  "soldUnits": 80,
  "listedUnits": 100,
  "sellThroughPct": 80,
  "bagsSold": 40,
  "itemsSold": 40,
  "topSellers": [
    "Daily Fresh Bag",
    "Chicken Sandwich"
  ],
  "uniqueBuyers": 60,
  "repeatPct": 40,
  "netEarningsMinor": 36800,
  "donatedKg": 14,
  "prior": {
    "salesMinor": 20000,
    "retailValueSoldMinor": 60000,
    "soldUnits": 25,
    "listedUnits": 40,
    "sellThroughPct": 63,
    "bagsSold": 25,
    "itemsSold": 0,
    "topSellers": [
      "Daily Fresh Bag"
    ],
    "uniqueBuyers": 25,
    "repeatPct": 0,
    "netEarningsMinor": 15400,
    "donatedKg": 5
  }
}
```

(trimmed `topSellers`: 3 rows in the fixture)


### GET /api/v1/savers/insights/sales-activity

- **Query:** common + `view=DAY|WINDOW`.
- **Screen:** B18 toggle and bar chart. `DAY` keys are always `MON`…`SUN` (show "Mon"…). `WINDOW` keys are local
  `"HH:mm-HH:mm"`, sorted. Banner: "<Day> is your best day, with <soldPct>% of food sold." Hide it when `best` is
  `null`.

**Response 200 — DAY view** (`insights-sales-activity.json` → `response200Day`)

```json
{
  "listed": 100,
  "sold": 80,
  "soldPct": 80,
  "rows": [
    {
      "key": "MON",
      "listed": 25,
      "sold": 24,
      "soldPct": 96
    },
    {
      "key": "TUE",
      "listed": 50,
      "sold": 40,
      "soldPct": 80
    }
  ],
  "best": {
    "key": "MON",
    "soldPct": 96
  }
}
```

(trimmed `rows`: 7 rows in the fixture)

**Response 200 — WINDOW view** (`insights-sales-activity.json` → `response200Window`)

```json
{
  "listed": 100,
  "sold": 80,
  "soldPct": 80,
  "rows": [
    {
      "key": "12:00-14:00",
      "listed": 55,
      "sold": 40,
      "soldPct": 73
    },
    {
      "key": "15:00-17:00",
      "listed": 45,
      "sold": 40,
      "soldPct": 89
    }
  ],
  "best": {
    "key": "15:00-17:00",
    "soldPct": 89
  }
}
```


### GET /api/v1/savers/insights/types

- **Screen:** B19 bags vs items.

**Response 200** (`insights-types.json` → `response200`)

```json
{
  "bags": {
    "listed": 45,
    "sold": 40,
    "soldPct": 89,
    "salesMinor": 32000,
    "retailValueSoldMinor": 96000
  },
  "items": {
    "listed": 55,
    "sold": 40,
    "soldPct": 73,
    "salesMinor": 16000,
    "retailValueSoldMinor": 48000
  }
}
```


### GET /api/v1/savers/insights/top-sellers

- **Query:** common + `kind=BAG` (default) | `ITEM`. The top 10, ranked by sold, then sales, then name.
- **Screen:** B20 BAG / ITEM tabs.

**Response 200** (`insights-top-sellers.json` → `response200`)

```json
{
  "rows": [
    {
      "rank": 1,
      "name": "Daily Fresh Bag",
      "sold": 24,
      "salesMinor": 19200,
      "soldPct": 96
    },
    {
      "rank": 2,
      "name": "Bakery Bag",
      "sold": 16,
      "salesMinor": 12800,
      "soldPct": 80
    }
  ]
}
```


### GET /api/v1/savers/insights/customers

- **Screen:** B21. `firstTime.count + repeat.count = uniqueBuyers`. `avgPurchasesPerBuyer` has 1 decimal. Gift
  recipients and nominees never count as buyers.

**Response 200** (`insights-customers.json` → `response200`)

```json
{
  "uniqueBuyers": 60,
  "repeatPct": 40,
  "firstTime": {
    "count": 36,
    "pct": 60
  },
  "repeat": {
    "count": 24,
    "pct": 40
  },
  "avgPurchasesPerBuyer": 1.2,
  "avgSpendPerBuyerMinor": 800
}
```


### GET /api/v1/savers/payments

- **Query:** common + `status=PROCESSING|PAID|REFUNDED|PARTIALLY_REFUNDED|FAILED|ADJUSTED` (filters `rows` only;
  `totals` always cover the whole period), `page`, `pageSize`.
- **Screen:** B22 totals. The donation banner (green) reads "Saveful donated $<donatedBySavefulMinor> from its
  commission on your sales this month to <donationRecipientName>." Hide it when the amount is 0 or the name is null.
  Rows are orders whose final outcome falls in the period, newest first. Collapsed: "Sale $<grossMinor>" / "Net
  earnings $<netMinor>". Tapping a row shows the breakdown: gross, fee, commission, adjustments (≤ 0), net. Always
  `grossMinor + adjustmentsMinor − feeMinor − commissionMinor = netMinor`, and net can be negative. Status pills:
  PROCESSING orange tint, PAID green, PARTIALLY_REFUNDED / ADJUSTED neutral, REFUNDED / FAILED red.

**Response 200** (`payments.json` → `response200`)

```json
{
  "netEarningsMinor": 3150,
  "totals": {
    "grossMinor": 7200,
    "feesMinor": 250,
    "commissionMinor": 800,
    "refundsMinor": 3000,
    "netMinor": 3150
  },
  "donatedBySavefulMinor": 80,
  "donationRecipientName": "Thankful for Farmers",
  "rows": [
    {
      "orderId": "cmxmj2mm100bzntrf9l32z9iq",
      "shortRef": "#0208",
      "reference": "SV-000208",
      "siteName": "Melbourne",
      "date": "2026-11-20T04:30:00.000Z",
      "lines": [
        {
          "name": "Bakery Bag",
          "quantity": 1
        }
      ],
      "grossMinor": 1200,
      "feeMinor": 0,
      "commissionMinor": 0,
      "adjustmentsMinor": -1200,
      "netMinor": 0,
      "status": "ADJUSTED",
      "payoutRef": null
    },
    {
      "orderId": "cmxmj2mlv00bxntrfrzxtys76",
      "shortRef": "#0207",
      "reference": "SV-000207",
      "siteName": "Melbourne",
      "date": "2026-11-20T04:30:00.000Z",
      "lines": [
        {
          "name": "Bakery Bag",
          "quantity": 1
        }
      ],
      "grossMinor": 1200,
      "feeMinor": 50,
      "commissionMinor": 0,
      "adjustmentsMinor": -1200,
      "netMinor": -50,
      "status": "REFUNDED",
      "payoutRef": null
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 25,
    "total": 6,
    "totalPages": 1
  }
}
```

(trimmed `rows`: 6 rows in the fixture)


(The 6 fixture rows cover every status: ADJUSTED, REFUNDED, PARTIALLY_REFUNDED, FAILED, PAID (`payoutRef: "po_1"`),
PROCESSING.)

### GET /api/v1/savers/payments/export.csv

- **Query:** the same as `GET /savers/payments` (`status` narrows the rows). It returns every row of the period.
- **Screen:** B22 "Export CSV" (required). Download with the auth header (`expo-file-system`
  `downloadAsync(url, path, { headers: { Authorization: 'Bearer …' } })`), then share with `expo-sharing`.
- **Response 200:** `text/csv; charset=utf-8` with a UTF-8 BOM and
  `Content-Disposition: attachment; filename="saveful-savers-payments-<from>-<to>.csv"`. The first line is a
  `# Saveful Savers export · from=… · to=… · …filters` comment. Header row:
  `date,reference,shortRef,siteName,lines,grossMinor,feeMinor,commissionMinor,adjustmentsMinor,netMinor,status,payoutRef`
  (`lines` = `"name × qty; …"`). At most 50,000 rows. No fixture (it is CSV, not JSON).

### GET /api/v1/savers/insights/donations

- **Query:** common + `page`, `pageSize` (default 25, max 100). `prior=true` adds `prior: { totalKg, completedCount }`.
- **Screen:** B23 food donated. `foodType` is the taxonomy **category key**, so show its label from
  `GET /savers/taxonomy`. Link "View Saveful Connect Insights" → the existing Connect insights.

**Response 200** (`insights-donations.json` → `response200`)

```json
{
  "totalKg": 14,
  "completedCount": 3,
  "rows": [
    {
      "recipientName": "South Yarra Community Pantry",
      "foodType": "BAKERY",
      "units": 10,
      "weightKg": 10,
      "collectedAt": "2026-11-29T23:00:00.000Z"
    },
    {
      "recipientName": "Prahran Food Support",
      "foodType": "BAKERY",
      "units": 3,
      "weightKg": 3,
      "collectedAt": "2026-11-22T23:00:00.000Z"
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 25,
    "total": 3,
    "totalPages": 1
  }
}
```

(trimmed `rows`: 3 rows in the fixture)


(The third fixture row has `foodType: "SANDWICHES"`, a test value that is not a taxonomy key. Real rows use the
category keys, e.g. `SANDWICHES_WRAPS`.)

### GET /api/v1/mfc/insights (the `savers` field)

- **Who:** the existing MFC insights reach rules (JWT). This is not a Savers route: the MFC impact screen already
  calls it. svforb added an optional `savers` field (S11b).
- **Screen:** `FoodImpactScreen`. When `savers` is `null`, the organisation never activated Savers: show nothing.
  Otherwise add a "Saveful Savers" section: food saved (`foodSavedKg` = sold + donated), donated, discarded,
  no-shows (`noShowUnits`, a count, not kg) and `bySite`. Never add it to the MFC Recorded / Recovered figures. Read it
  in `normalizeInsights` as an optional field. kg are estimates ("about"). When `unknownWeightUnits > 0`, add "plus N
  items without a known weight".

**Response 200 (`savers` field only)**: Example from CONTRACT (not a recorded fixture) (handoff `api/S11.md`)

```json
{ "foodSavedKg": 5.25, "soldToCustomersKg": 4, "donatedKg": 1.25, "discardedKg": 0.5, "withdrawnToRetailKg": 0,
  "otherKg": 0, "noShowUnits": 1, "unknownWeightUnits": 3, "weightBasis": "ESTIMATED",
  "byPathway": [{ "pathway": "SOLD_TO_CONSUMER", "units": 11, "kg": 4 }, { "pathway": "DONATED", "units": 2, "kg": 1.25 },
                { "pathway": "DISCARDED", "units": 1, "kg": 0.5 }, { "pathway": "NO_SHOW", "units": 1, "kg": 0 }],
  "bySite": [{ "siteId": 12, "siteName": "South Yarra", "kg": 5.25 }] }
```

### Also available to the app (not required by BA7)

The BA7 tasks don't name these. They are business-app routes in CONTRACT B.7 / B.11.

- `GET /api/v1/savers/statements?from=YYYY-MM&to=YYYY-MM&page&pageSize`: monthly statements (S13). **Who:** head
  office (ORG_ADMIN / SUPER_ADMIN) and the view-only Enterprise Admin. Others get `403`. Newest month first, one row
  per month and currency: never add rows of different currencies together.

**Response 200** (`statements.json` → `response200`)

```json
{
  "rows": [
    {
      "id": "cmxmj2ze8000kntrft7eon6es",
      "period": "2026-11",
      "currency": "AUD",
      "grossMinor": 4000,
      "feesMinor": 150,
      "commissionMinor": 710,
      "refundsMinor": 300,
      "netMinor": 2840,
      "donatedBySavefulMinor": 69
    },
    {
      "id": "cmxmj2ze2000jntrfl9p84p30",
      "period": "2026-11",
      "currency": "NZD",
      "grossMinor": 1600,
      "feesMinor": 30,
      "commissionMinor": 314,
      "refundsMinor": 0,
      "netMinor": 1256,
      "donatedBySavefulMinor": 31
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 25,
    "total": 2,
    "totalPages": 1
  }
}
```


- `GET /api/v1/savers/statements/:id/export.csv`: one statement as CSV (UTF-8 BOM, one row per order plus a `TOTAL`
  row). Another organisation's statement gets `404`.
- `GET /api/v1/savers/insights/:section/export.csv` with `section` = `overview|outcomes|sites|customers|donations|listings`
  (PB1): the same query as the JSON. An unknown section gets `404`.

---

## BA8 — Push notifications & preferences

Screens: no new design. This milestone covers the push router in `src/services/pushNotifications.ts` and the Savers
section in Account → Notification settings.

### GET /api/v1/savers/notification-preferences

- **Who:** any business user, for their own preferences (charity / farmer / driver get `404`).
- **Screen:** Notification settings, Savers section: one row per type with `PUSH` | `EMAIL` | `BOTH` | `OFF`. GET
  returns every type, and the default is `PUSH`.

**Response 200** (`notification-preferences.json` → `response200`)

```json
{
  "types": {
    "SAVERS_NEW_ORDER": "BOTH",
    "SAVERS_ORDER_CANCELLED": "PUSH",
    "SAVERS_WINDOW_STARTING": "PUSH",
    "SAVERS_NO_SHOW": "EMAIL",
    "SAVERS_ISSUE_RAISED": "PUSH",
    "SAVERS_PAYOUT_FAILED": "PUSH",
    "SAVERS_LISTING_EXPIRING": "OFF",
    "SAVERS_VERIFICATION_CHANGED": "PUSH",
    "SAVERS_RECURRING_CONFIRM": "PUSH"
  }
}
```


### PUT /api/v1/savers/notification-preferences

- **Body:** `{ types: { <TYPE>: "PUSH"|"EMAIL"|"BOTH"|"OFF" } }`. Send only the types that changed, and the others
  are kept. The response has the full GET shape. Monthly statements are always emailed whatever is set here.

**Request** (`notification-preferences.json` → `request`)

```json
{
  "types": {
    "SAVERS_NEW_ORDER": "BOTH",
    "SAVERS_LISTING_EXPIRING": "OFF",
    "SAVERS_NO_SHOW": "EMAIL"
  }
}
```


**Response 200:** the GET shape. The fixture `response200` above is the answer to this request.

**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | — | Unknown type or channel | Client bug; reload preferences |

### Push notification types (business app)

The push `data` payload is `{ type, organisationId, …fields below, deepLink?, notificationId }`, and every value is a
string (`siteId` too). Route on `data.type`. Check `SAVERS_*` types **before** the existing `includes('collect')` /
`includes('listing')` checks. When `siteId` is present, set the current site first. All push copy is DRAFT on the
server. The deep links and data fields below are taken from svforb's `savers-business-notifier.ts`.

| `data.type` | Extra `data` fields | `deepLink` (server) | BA8 route | When |
|---|---|---|---|---|
| `SAVERS_NEW_ORDER` | `orderId`, `siteId` | `savefulbusiness://savers/orders/{orderId}` | B11 | An order was paid |
| `SAVERS_ORDER_CANCELLED` | `orderId`, `siteId` | `savefulbusiness://savers/orders/{orderId}` | B11 | Cancelled by the consumer or Saveful (not for the business's own close-today) |
| `SAVERS_WINDOW_STARTING` | `siteId`, `windowStart` | **none**: route on `type` | B11 | 15 min before a window with orders still awaiting collection |
| `SAVERS_NO_SHOW` | `orderId`, `siteId` | `savefulbusiness://savers/orders/{orderId}` | B11 | An order became a no-show |
| `SAVERS_ISSUE_RAISED` | `issueId`, `orderId`, `siteId` | `savefulbusiness://savers/issues/{issueId}` | B24 | A customer reported a problem |
| `SAVERS_PAYOUT_FAILED` | — | `savefulbusiness://savers/activation` | B22 (per BA8; the server link opens B00) | A payout failed for good |
| `SAVERS_LISTING_EXPIRING` | `listingId`, `siteId` | `savefulbusiness://savers/listings/{listingId}` | B10 | 30 min before `collectionEnd` with units left |
| `SAVERS_VERIFICATION_CHANGED` | — | `savefulbusiness://savers/activation` | B00 | The payout account needs attention again |
| `SAVERS_RECURRING_CONFIRM` | `listingId`, `ruleId`, `siteId`, `reason` (`CONFIRM` \| `DECLARATION_EXPIRED` \| `AUTO_PUBLISH_FAILED`) | `savefulbusiness://savers/listings/{listingId}` | Recurring confirm sheet (BA9) | 24 h before a recurring window, when the draft needs confirming |

Notes:
- There is no business `GET` for a single order or issue. For an `orders/{orderId}` deep link, open B11 for the site
  and highlight `orderId` if it is in the collections view (for a cancelled order it will not be). For
  `issues/{issueId}`, open B24 and find the issue in the list.
- Other pushes the business app gets from svforb (not Savers; no BA milestone): `BILLING_PAYMENT_FAILED` /
  `BILLING_PAYMENT_RECOVERED` with `deepLink` `savefulbusiness://billing` (S16). Don't let the `savers_` router catch
  them.

---

## BA9 — Listing efficiency

Screens: no design. Site defaults screen, the "Repeat this listing" recurring rule form (from B07), the recurring
confirm sheet (from push), and bulk list from My Products. Bulk list starts from `GET /savers/products`
([BA2](#get-apiv1saversproducts)).

**Who:** as listings (BA3). Exceptions: a site settings PUT needs site admin or above, and notification preferences
are the user's own (BA8). View-only gets `403 SAVERS_VIEW_ONLY` on writes. Another organisation or a site out of reach
gets `404`.

### GET /api/v1/savers/sites/:siteId/settings

- **Who:** anyone with the site in reach, including view-only.
- **Screen:** the site defaults screen, and prefill for B06 (today's window from `defaultWindowStartLocal` /
  `defaultWindowEndLocal` in `siteTimezone`, plus `collectionInstructions`). Defaults never overwrite fields the user
  already edited. `updatedAt: null` means nothing has been saved yet, and the values come from the site's own
  collection settings.

**Response 200:** the same shape as the PUT response below (`site-settings.json` → `response200`).

### PUT /api/v1/savers/sites/:siteId/settings

- **Who:** site admin or above for that site. STAFF get `400` (not `403`), and view-only gets `403 SAVERS_VIEW_ONLY`.
- **Body (partial):** `defaultWindowStartLocal`, `defaultWindowEndLocal` (`"HH:mm"`), `collectionInstructions`
  (≤ 500), `collectionHours: { days: ["MON".."SUN"] (unique, ≤ 7), start, end }`. `null` resets a field to the
  site's own value. Savers `collectionHours` also drive the `OUTSIDE_COLLECTION_HOURS` warning. Saving never changes
  the site's Connect settings.

**Request** (`site-settings.json` → `request`)

```json
{
  "defaultWindowStartLocal": "16:00",
  "defaultWindowEndLocal": "18:00",
  "collectionInstructions": "Collect at the side door.",
  "collectionHours": {
    "days": [
      "SAT"
    ],
    "start": "09:00",
    "end": "12:00"
  }
}
```

**Response 200** (`site-settings.json` → `response200`)

```json
{
  "siteId": "<siteId>",
  "siteTimezone": "Australia/Melbourne",
  "defaultWindowStartLocal": "16:00",
  "defaultWindowEndLocal": "18:00",
  "collectionInstructions": "Collect at the side door.",
  "collectionHours": {
    "days": [
      "SAT"
    ],
    "start": "09:00",
    "end": "12:00"
  },
  "updatedAt": "<iso>"
}
```


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | — | Bad `"HH:mm"`, bad day, or STAFF | Inline / hide Save for staff |
| 403 | `SAVERS_VIEW_ONLY` | View-only | Hide Save |
| 404 | `SAVERS_FORBIDDEN_SITE` / — | Site out of reach | Generic not-found |

### POST /api/v1/savers/recurring-rules

- **Headers:** `Idempotency-Key` **optional** (uuid). The same key and body return the same rule, and the same key
  with another body returns `409 SAVERS_IDEMPOTENCY_CONFLICT`. Send one per Save tap.
- **Body:** the listing create body **without** `availableFrom, collectionStart, collectionEnd, foodDate,
  batchNumber, saveAsProduct`, plus `daysOfWeek` (`"MON"`…`"SUN"`, 1–7, unique), `windowStartLocal` and
  `windowEndLocal` (`"HH:mm"` site-local; an end at or before the start means the next day),
  `availableFromLocal?`, `foodDateOffsetDays?` (0–30, default 0; USE_BY / BEST_BEFORE only), `autoPublish?`
  (default false), `declarationAccepted?` + `termsVersion?` (**required with `autoPublish`**; sending them renews the
  declaration for 7 days), `active?` (default true). `quantityTotal` and `foodDateType` are required. With
  `productId`, food fields can be left out and are taken from the product each time.
- **Screen:** "Repeat this listing" from B07. `201` returns the rule. Show `nextOccurrence`, `lastOccurrence`
  (`status` `PENDING|AWAITING_CONFIRMATION|PUBLISHED|SKIPPED`, `reason`) and `autoPublishBlocked`. If today's window is
  less than 24 h away, its draft is made straight away.

**Request** (`recurring-rules.json` → `request`)

```json
{
  "siteId": "<siteId>",
  "kind": "BAG",
  "name": "Bakery Bag",
  "description": "A mix of today’s bakery items.",
  "categoryKey": "BAKERY",
  "foodType": "READY_TO_EAT",
  "allergens": [
    "GLUTEN"
  ],
  "mayContainAllergens": true,
  "storage": "AMBIENT",
  "instructions": "Collect at the front counter.",
  "referencePriceMinor": 1800,
  "saverPriceMinor": 600,
  "quantityTotal": 5,
  "foodDateType": "BEST_BEFORE",
  "foodDateOffsetDays": 1,
  "daysOfWeek": [
    "MON",
    "TUE"
  ],
  "windowStartLocal": "16:00",
  "windowEndLocal": "18:00"
}
```

(trimmed `daysOfWeek`: 5 rows in the fixture)

**Response 201** (`recurring-rules.json` → `response201`)

```json
{
  "id": "<ruleId>",
  "siteId": "<siteId>",
  "siteTimezone": "Australia/Melbourne",
  "productId": null,
  "kind": "BAG",
  "name": "Bakery Bag",
  "description": "A mix of today’s bakery items.",
  "categoryKey": "BAKERY",
  "foodType": "READY_TO_EAT",
  "imageUrl": null,
  "allergens": [
    "GLUTEN"
  ],
  "mayContainAllergens": true,
  "dietary": [],
  "typicalContents": [],
  "storage": "AMBIENT",
  "instructions": "Collect at the front counter.",
  "referencePriceMinor": 1800,
  "saverPriceMinor": 600,
  "quantityTotal": 5,
  "maxPerCustomer": null,
  "foodDateType": "BEST_BEFORE",
  "foodDateOffsetDays": 1,
  "foodDateTime": null,
  "daysOfWeek": [
    "MON",
    "TUE"
  ],
  "windowStartLocal": "16:00",
  "windowEndLocal": "18:00",
  "availableFromLocal": null,
  "autoPublish": false,
  "declarationRenewedAt": null,
  "declarationExpiresAt": null,
  "autoPublishBlocked": false,
  "active": true,
  "nextOccurrence": {
    "date": "2026-12-01",
    "collectionStart": "2026-12-01T05:00:00.000Z",
    "collectionEnd": "2026-12-01T07:00:00.000Z",
    "generateAt": "2026-11-30T05:00:00.000Z"
  },
  "lastOccurrence": {
    "date": "2026-11-30",
    "status": "AWAITING_CONFIRMATION",
    "reason": null,
    "listingId": "<listingId>"
  },
  "createdAt": "<iso>",
  "updatedAt": "<iso>"
}
```

(trimmed `daysOfWeek`: 5 rows in the fixture)


(`daysOfWeek` in the fixture is `MON, TUE, WED, THU, FRI` in both the request and the response.)


**Errors**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | `SAVERS_INVALID_PRICE`, `SAVERS_DISCOUNT_TOO_LOW`, `SAVERS_INVALID_QUANTITY`, `SAVERS_INVALID_WINDOW`, `SAVERS_WINDOW_AFTER_USE_BY` | The rule fails for its next date | Inline, as B06 |
| 400 | `SAVERS_DECLARATION_REQUIRED` / `SAVERS_TERMS_REQUIRED` | `autoPublish` without a declaration / old terms | Show the declaration tick |
| 400 | — | Bad `Idempotency-Key` (not a uuid) | Client bug |
| 409 | `SAVERS_IDEMPOTENCY_CONFLICT` | Same key, other body | Create a new key |

### GET /api/v1/savers/recurring-rules

- **Query:** `siteId`, `page`, `pageSize`. Returns `{ rows: [rule…], pagination }`, newest first. The rule shape is
  as in `recurring-rules.json` → `response201` above. There is no list fixture.

### GET /api/v1/savers/recurring-rules/:id

- Returns one rule (the shape of `response201` above). A deleted rule or one out of reach gets `404`.

### PATCH /api/v1/savers/recurring-rules/:id

- **Body:** any rule field except `siteId, productId, kind`. It applies to dates not yet generated. To edit a
  draft that already exists, use the normal listing PATCH. To renew the 7-day declaration, send
  `{ "declarationAccepted": true, "termsVersion": "…" }`. `{ "active": false }` pauses the rule
  (`nextOccurrence: null`). Turning `autoPublish` on without a current declaration gets
  `400 SAVERS_DECLARATION_REQUIRED`. Returns `200` with the rule.

**Request**: Example from CONTRACT (not a recorded fixture) (handoff `api/S14.md`, renew the declaration)

```json
{ "declarationAccepted": true, "termsVersion": "savers-business-2026-12" }
```

**Errors:** the same 400 codes as POST; `403 SAVERS_VIEW_ONLY`; `404`.

### DELETE /api/v1/savers/recurring-rules/:id

- Returns `204`. No more listings are made, and the rule's drafts still awaiting confirmation are removed.
  **Errors:** `403 SAVERS_VIEW_ONLY`; `404`.

### POST /api/v1/savers/listings/:id/confirm

- **Body:** the publish body `{ declarationAccepted, termsVersion }`. Allowed only for a recurring draft awaiting
  confirmation (B09 Draft row with `awaitingConfirmation: true`, or push `SAVERS_RECURRING_CONFIRM`).
- **Screen:** the confirm sheet. The user may edit the quantity or price first with the normal draft
  `PATCH /savers/listings/:id`. "Skip" means doing nothing: when the window ends, the draft is deleted (GET → `404`)
  and the rule's `lastOccurrence` shows `SKIPPED` / `NOT_CONFIRMED`. For push `reason: DECLARATION_EXPIRED`, offer
  "Renew" (PATCH the rule with the declaration). No Idempotency-Key: a second confirm gets `409`.

**Request** (`recurring-confirm.json` → `request`)

```json
{
  "declarationAccepted": true,
  "termsVersion": "savers-business-2026-12"
}
```

**Response 200** (`recurring-confirm.json` → `response200`)

```json
{
  "id": "<listingId>",
  "siteId": "<siteId>",
  "kind": "BAG",
  "name": "Bakery Bag",
  "imageUrl": null,
  "categoryKey": "BAKERY",
  "referencePriceMinor": 1800,
  "saverPriceMinor": 600,
  "currency": "AUD",
  "quantityTotal": 5,
  "sold": 0,
  "reserved": 0,
  "withdrawn": 0,
  "remaining": 5,
  "availableFrom": "2026-11-30T00:00:00.000Z",
  "collectionStart": "2026-11-30T05:00:00.000Z",
  "collectionEnd": "2026-11-30T07:00:00.000Z",
  "status": "LIVE",
  "derivedStatus": "LIVE",
  "pausedReason": null,
  "version": 1,
  "awaitingConfirmation": false,
  "productId": null,
  "recurringRuleId": "<ruleId>",
  "description": "A mix of today’s bakery items.",
  "foodType": "READY_TO_EAT",
  "allergens": [
    "GLUTEN"
  ],
  "mayContainAllergens": true,
  "dietary": [],
  "typicalContents": [],
  "storage": "AMBIENT",
  "instructions": "Collect at the front counter.",
  "savingMinor": 1200,
  "savingPct": 67,
  "maxPerCustomer": null,
  "batchNumber": null,
  "foodDateType": "BEST_BEFORE",
  "foodDate": "2026-12-01",
  "foodDateTime": null,
  "saveAsProduct": false,
  "publishedAt": "2026-11-30T00:00:00.000Z",
  "endedAt": null,
  "warnings": [],
  "createdAt": "2026-12-14T00:21:40.292Z",
  "updatedAt": "2026-12-14T00:21:40.341Z"
}
```


**Errors:** the same as publish ([BA3](#post-apiv1saverslistingsidpublish)), plus `409` (no code) when it is not a
recurring draft awaiting confirmation, and `404` when the draft was skipped (deleted).

### POST /api/v1/savers/listings/bulk

- **Headers:** `Idempotency-Key` **required** (uuid; `400` without it). Retrying with the same key returns the same
  answer, so it is safe after a timeout. A `409` "still being processed" means retry with the same key shortly. The
  same key with another body returns `409 SAVERS_IDEMPOTENCY_CONFLICT`.
- **Body:** `siteId`, `collectionStart` and `collectionEnd` (shared UTC window, ≤ 24 h), `items` (1–50 rows of
  `{ productId, saverPriceMinor, referencePriceMinor, quantityTotal (1–999), foodDateType, foodDate? }`),
  `declarationAccepted`, `termsVersion`. Each row is created and published from the product, using the site's default
  `collectionInstructions`.
- **Screen:** multi-select in My Products → shared window → price and quantity per row. The `200` response has
  `created` (listings, in request order) and `errors: [{ index, code, message }]`. Show each error next to its row
  (`index` = position in `items`) and keep the ones that were published. Row `code` is a §I code, `NOT_FOUND`
  (product) or `INVALID`.

**Request** (`listings-bulk.json` → `request`)

```json
{
  "siteId": "<siteId>",
  "collectionStart": "2026-11-30T05:00:00Z",
  "collectionEnd": "2026-11-30T07:00:00Z",
  "items": [
    {
      "productId": "<productId>",
      "saverPriceMinor": 600,
      "referencePriceMinor": 1800,
      "quantityTotal": 4,
      "foodDateType": "BEST_BEFORE",
      "foodDate": "2026-12-01"
    },
    {
      "productId": "<productId>",
      "saverPriceMinor": 900,
      "referencePriceMinor": 900,
      "quantityTotal": 4,
      "foodDateType": "BEST_BEFORE",
      "foodDate": "2026-12-01"
    }
  ],
  "declarationAccepted": true,
  "termsVersion": "savers-business-2026-12"
}
```

(trimmed `items`: 6 rows in the fixture)

**Response 200** (`listings-bulk.json` → `response200`)

```json
{
  "created": [
    {
      "id": "<listingId>",
      "siteId": "<siteId>",
      "kind": "BAG",
      "name": "Bakery Bag",
      "imageUrl": null,
      "categoryKey": "BAKERY",
      "referencePriceMinor": 1800,
      "saverPriceMinor": 600,
      "currency": "AUD",
      "quantityTotal": 4,
      "sold": 0,
      "reserved": 0,
      "withdrawn": 0,
      "remaining": 4,
      "availableFrom": "2026-11-30T00:00:00.000Z",
      "collectionStart": "2026-11-30T05:00:00.000Z",
      "collectionEnd": "2026-11-30T07:00:00.000Z",
      "status": "LIVE",
      "derivedStatus": "LIVE",
      "pausedReason": null,
      "version": 1,
      "awaitingConfirmation": false,
      "productId": "<productId>",
      "recurringRuleId": null,
      "description": "Bread and pastries.",
      "foodType": "READY_TO_EAT",
      "allergens": [],
      "mayContainAllergens": false,
      "dietary": [],
      "typicalContents": [],
      "storage": "AMBIENT",
      "instructions": "Ask at the bakery counter.",
      "savingMinor": 1200,
      "savingPct": 67,
      "maxPerCustomer": null,
      "batchNumber": null,
      "foodDateType": "BEST_BEFORE",
      "foodDate": "2026-12-01",
      "foodDateTime": null,
      "saveAsProduct": false,
      "publishedAt": "2026-11-30T00:00:00.000Z",
      "endedAt": null,
      "warnings": [],
      "createdAt": "2026-12-14T00:22:12.338Z",
      "updatedAt": "2026-12-14T00:22:12.376Z"
    },
    {
      "id": "<listingId>",
      "siteId": "<siteId>",
      "kind": "ITEM",
      "name": "Chicken Sandwich",
      "imageUrl": null,
      "categoryKey": "SANDWICHES_WRAPS",
      "referencePriceMinor": 900,
      "saverPriceMinor": 450,
      "currency": "AUD",
      "quantityTotal": 3,
      "sold": 0,
      "reserved": 0,
      "withdrawn": 0,
      "remaining": 3,
      "availableFrom": "2026-11-30T00:00:00.000Z",
      "collectionStart": "2026-11-30T05:00:00.000Z",
      "collectionEnd": "2026-11-30T07:00:00.000Z",
      "status": "LIVE",
      "derivedStatus": "LIVE",
      "pausedReason": null,
      "version": 1,
      "awaitingConfirmation": false,
      "productId": "<productId>",
      "recurringRuleId": null,
      "description": "Bread and pastries.",
      "foodType": "READY_TO_EAT",
      "allergens": [
        "GLUTEN"
      ],
      "mayContainAllergens": false,
      "dietary": [],
      "typicalContents": [],
      "storage": "CHILLED",
      "instructions": "Ask at the bakery counter.",
      "savingMinor": 450,
      "savingPct": 50,
      "maxPerCustomer": null,
      "batchNumber": null,
      "foodDateType": "USE_BY",
      "foodDate": "2026-11-30",
      "foodDateTime": null,
      "saveAsProduct": false,
      "publishedAt": "2026-11-30T00:00:00.000Z",
      "endedAt": null,
      "warnings": [],
      "createdAt": "2026-12-14T00:22:12.399Z",
      "updatedAt": "2026-12-14T00:22:12.418Z"
    }
  ],
  "errors": [
    {
      "index": 1,
      "code": "SAVERS_INVALID_PRICE",
      "message": "The Saver price must be lower than the normal price or minimum value."
    },
    {
      "index": 3,
      "code": "SAVERS_INSUFFICIENT_STOCK",
      "message": "Not enough stock available."
    }
  ]
}
```

(trimmed `errors`: 4 rows in the fixture)


The full fixture sends 6 rows. 2 are created (rows 0 and 2), and `errors` holds 4: index 1 `SAVERS_INVALID_PRICE`,
index 3 `SAVERS_INSUFFICIENT_STOCK`, index 4 `NOT_FOUND`, index 5 `SAVERS_INVALID_QUANTITY`.

**Errors (whole request, nothing created)**

| HTTP | code | When | Screen shows |
|---|---|---|---|
| 400 | — | Validation (1–50 items), missing `Idempotency-Key` | Client bug |
| 400 | `SAVERS_DECLARATION_REQUIRED` / `SAVERS_TERMS_REQUIRED` | Declaration / terms | Show the declaration / B00 terms |
| 403 | `SAVERS_VIEW_ONLY`, `SAVERS_NOT_ACTIVATED`, `SAVERS_MODULE_OFF` | As publish | As publish |
| 404 | `SAVERS_FORBIDDEN_SITE` | Site out of reach | Generic not-found |
| 409 | `SAVERS_MARKET_NOT_LIVE`, `SAVERS_PAYOUT_NOT_READY` | As publish | As publish |
| 409 | `SAVERS_IDEMPOTENCY_CONFLICT` / — | Same key with another body / still processing | Create a new key / retry the same key |

---

## BA10 — QA walk & release

Screens: all.

No new endpoints. Check against this page:
- Every screen handles loading, empty, error with retry, offline, view-only (`SAVERS_VIEW_ONLY`) and
  `SAVERS_MODULE_OFF`.
- Every mutating call with a required `Idempotency-Key` sends the same key again on retry: handover, close-today,
  donate, bulk.
- Double taps are blocked on the calls without one: create, publish, relist, confirm, recall.
- B02 loads its two counts in parallel. Lists are virtualised and use `pagination`.
- The socket subscribes again after reconnect, and B11 keeps its 15 s poll.
- Push router tests cover every type in the BA8 table.

---

## Endpoint index

All paths are under `https://s4b.saveful.app/api/v1`. I checked every row against the svforb controllers
(`src/modules/savers/**/**.controller.ts`; `mfc/insights` in `src/modules/make-food-count/controllers/`). "Fixture" is
the file in `contracts/fixtures/business/`, and "—" means no recorded fixture (the example is labelled in the section).

| Method | Path | Milestone | Fixture | Idempotency-Key |
|---|---|---|---|---|
| GET | `/savers/activation` | BA1 (also BA0 site picker) | `activation.json` | — |
| POST | `/savers/activation/food-safety` | BA1 | — (response = `activation.json` shape) | — |
| PUT | `/savers/activation/sites` | BA1 | — (response = `activation.json` shape) | — |
| POST | `/savers/activation/payout-link` | BA1 | `activation-payout-link.json` | — |
| POST | `/savers/activation/activate` | BA1 | — (response = `activation.json` → `response200Active` shape) | — |
| GET | `/savers/activation/stripe-return` | BA1 (Stripe redirect only, never called by the app) | — | — |
| GET | `/savers/business-payment-method` | BA1 | `business-payment-method.json` → `response200` | — |
| POST | `/savers/business-payment-method/setup` | BA1 (portal page calls it, not the app) | `business-payment-method.json` → `setup200` | — |
| DELETE | `/savers/business-payment-method` | BA1 (portal page) | — | — |
| GET | `/savers/products` | BA2, BA9 | `products-list.json` | — |
| GET | `/savers/products/:id` | BA2 | `product.json` | — |
| POST | `/savers/products` | BA2 (optional) | — | — |
| PATCH | `/savers/products/:id` | BA2 | — | — |
| DELETE | `/savers/products/:id` | BA2 | — (204) | — |
| GET | `/savers/taxonomy` | BA2, BA3, BA7 | `taxonomy.json` | — |
| POST | `/savers/products/photos` | BA3 | — | — |
| POST | `/savers/listings/estimate` | BA3 | `listings-estimate.json` | — |
| POST | `/savers/listings` | BA3 | `listing.json` → `create201Draft` | — (guard double tap) |
| POST | `/savers/listings/:id/publish` | BA3 | `listing.json` → `publish200Live` | **not read** (guard double tap) |
| GET | `/savers/listings` | BA4, BA1 (B02 count) | `listings-list.json` | — |
| GET | `/savers/listings/:id` | BA4 | — (shape = `listing.json`) | — |
| PATCH | `/savers/listings/:id` | BA4, BA3 (drafts), BA9 (confirm edits) | `listing.json` → `patch200Published` | — |
| POST | `/savers/listings/:id/pause` | BA4 | — | — |
| POST | `/savers/listings/:id/resume` | BA4 | — | — |
| POST | `/savers/listings/:id/withdraw-unsold` | BA4 | — | — |
| POST | `/savers/listings/:id/duplicate` | BA4 | — | — |
| GET | `/savers/sites/:siteId/close-preview` | BA4 | `close-preview.json` | — |
| POST | `/savers/sites/:siteId/close-today` | BA4 | `close-today.json` | **required** |
| GET | `/savers/collections` | BA5, BA1 (B02 count) | `collections-view.json` | — |
| GET | `/savers/collections/preparation` | BA5 | `collections-preparation.json` | — |
| POST | `/savers/collections/verify-code` | BA5 | `collections-verify-code.json` | — |
| POST | `/savers/orders/:orderId/handover` | BA5 | `collections-handover.json` | **required** |
| POST | `/savers/orders/:orderId/allow-late` | BA5 | `collections-allow-late.json` | — |
| WS | `/savers` namespace (socket.io, host without `/api/v1`) | BA5 (client in BA0) | `socket-events.json` | — |
| GET | `/savers/listings/:id/remaining` | BA6 | `listing-remaining.json` | — |
| POST | `/savers/listings/:id/relist` | BA6 | `listing-relist.json` | — (guard double tap) |
| POST | `/savers/listings/:id/donate` | BA6 | `listing-donate.json` | **required** |
| POST | `/savers/listings/:id/close` | BA6 | `listing-close.json` | — |
| GET | `/savers/issues` | BA6 | `issues-list.json` | — |
| POST | `/savers/issues/:id/reply` | BA6 | `issue-reply.json` | — |
| POST | `/savers/issues/:id/accept-refund` | BA6 | `issue-accept-refund.json` | — |
| POST | `/savers/recalls` | BA6 | `recall.json` | — (guard double tap) |
| GET | `/savers/insights/overview` | BA7 | `insights-overview.json`, `insights-overview-prior.json` | — |
| GET | `/savers/insights/sales-activity` | BA7 | `insights-sales-activity.json` | — |
| GET | `/savers/insights/types` | BA7 | `insights-types.json` | — |
| GET | `/savers/insights/top-sellers` | BA7 | `insights-top-sellers.json` | — |
| GET | `/savers/insights/customers` | BA7 | `insights-customers.json` | — |
| GET | `/savers/payments` | BA7 | `payments.json` | — |
| GET | `/savers/payments/export.csv` | BA7 | — (CSV) | — |
| GET | `/savers/insights/donations` | BA7 | `insights-donations.json` | — |
| GET | `/mfc/insights` (`savers` field) | BA7 | — (example in `api/S11.md`) | — |
| GET | `/savers/statements` | BA7 (optional, no screen in milestone) | `statements.json` | — |
| GET | `/savers/statements/:id/export.csv` | BA7 (optional) | — (CSV) | — |
| GET | `/savers/insights/:section/export.csv` | BA7 (optional) | — (CSV) | — |
| GET | `/savers/notification-preferences` | BA8 | `notification-preferences.json` → `response200` | — |
| PUT | `/savers/notification-preferences` | BA8 | `notification-preferences.json` | — |
| GET | `/savers/sites/:siteId/settings` | BA9, BA3 (prefill) | `site-settings.json` → `response200` | — |
| PUT | `/savers/sites/:siteId/settings` | BA9 | `site-settings.json` | — |
| POST | `/savers/recurring-rules` | BA9 | `recurring-rules.json` | optional |
| GET | `/savers/recurring-rules` | BA9 | — | — |
| GET | `/savers/recurring-rules/:id` | BA9 | — (shape = `recurring-rules.json` → `response201`) | — |
| PATCH | `/savers/recurring-rules/:id` | BA9 | — | — |
| DELETE | `/savers/recurring-rules/:id` | BA9 | — (204) | — |
| POST | `/savers/listings/:id/confirm` | BA9 | `recurring-confirm.json` | — |
| POST | `/savers/listings/bulk` | BA9 | `listings-bulk.json` | **required** |

Not used by the business app (portal or other clients only), so not documented here: `POST /savers/products/import`
and `GET /savers/products/import/:jobId` (portal CSV import; `products-import*.json`), `GET /savers/insights/outcomes`,
`/needs-attention` and `/sites` (portal D01/D03; `insights-outcomes.json`, `insights-needs-attention.json`,
`insights-sites.json`), `GET/PUT /savers/modules` (portal D07), and `POST /billing/modules/switch` (S16 billing; no BA
milestone).
