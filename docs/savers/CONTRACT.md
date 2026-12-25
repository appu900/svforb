<!-- Synced copy of ~/Documents/saveful/savers-milestones/CONTRACT.md. Edit the master, then run scripts/sync-docs.sh. -->

# Saveful Savers — API & Event Contract (v1.0)

Every field name, enum value, error code and event type here is binding. **Never invent fields.** If a
milestone needs something not here, stop, ask, then update this file (master first, then sync to all repos).

## A. Conventions

- **svforb** base: `https://s4b.saveful.app/api/v1`. Business routes `/savers/*` (business JWT). Admin routes
  `/admin/savers/*` (`PlatformAdminGuard`). Internal `/internal/savers/*` and `/internal/analytics/savers/*`
  (`InternalHmacGuard`, ARCHITECTURE §4).
- **sv1** base: `https://backend.saveful.app/api`. Consumer routes `/savers/*` (sv1 JWT). Internal
  `/internal/savers/events` (svforb HMAC).
- JSON, camelCase. Money: `{ "amountMinor": 600, "currency": "AUD" }` is written as `…Minor` integer fields with
  an order/listing-level `currency`. Times: ISO-8601 UTC strings; the response also carries `siteTimezone`
  (IANA) so clients format local times. Dates without time (`foodDate`): `YYYY-MM-DD`.
- IDs exposed outside svforb are `publicId` strings (cuid). Internal Int ids never leave svforb.
- **Errors**: Nest HttpException with body `{ "statusCode", "code", "message", "details"? }`. `code` values are
  listed in §I. Clients branch on `code`, never on `message`.
- **Pagination** (lists): request `?page=1&pageSize=25` (max 100); response
  `{ "rows": [...], "pagination": { "page", "pageSize", "total", "totalPages" } }` (matches enterprise pagination).
- **Idempotency**: all money/stock-changing POSTs accept `Idempotency-Key` (uuid). Same key + same body → same
  result; same key + different body → 409 `SAVERS_IDEMPOTENCY_CONFLICT`.
- Sites keep their existing Int ids (the business app and portal already use them). Business routes take
  the Int `siteId`. Consumer-facing payloads (internal API, events) use `siteRef = "site_" + id`.
  Listings, orders, products, invites and issues are exposed only by `publicId`. (Decision: do not migrate
  Site ids.)

---

## B. svforb business API  (`/savers/*`, business JWT; Saveful-Business app + Saveful-enterPrise portal)

### B.1 Activation & payout (B00)
| Method & path | Purpose |
|---|---|
| `GET /savers/activation` | Checklist state |
| `POST /savers/activation/food-safety` | `{ foodRegistrations: [{state, number}], insuranceConfirmed: true, declarationText }` |
| `PUT /savers/activation/sites` | `{ siteIds: number[] }` participating sites |
| `POST /savers/activation/payout-link` | `{ target: "APP"\|"PORTAL" }` → `{ url, expiresAt }` (Stripe Account Link; svforb builds https return/refresh URLs) |
| `GET /savers/activation/stripe-return?target&result` | Public 302 to `savefulbusiness://savers/activation?result=RETURN\|REFRESH` or the portal page |
| `POST /savers/activation/activate` | `{ termsVersion, accepted: true }` → activation (R-ACT-01/02) |

`GET /savers/activation` response:
```json
{ "status": "PENDING_VERIFICATION", "market": { "code": "AU", "currency": "AUD", "commissionBps": 2000,
  "donationEnabled": true, "donationShareBps": 1000, "donationRecipientName": "Thankful for Farmers (Thankful Foundation)" },
  "example": { "saleMinor": 1000, "feeMinor": 50, "netMinor": 950, "businessGetsMinor": 760, "savefulShareMinor": 190,
    "donationMinor": 19, "savefulKeepsMinor": 171 },
  "steps": { "businessDetails": { "state": "DONE", "missing": [] },
             "payoutAccount": { "state": "VERIFY", "requirementsDue": ["external_account"] },
             "foodSafety": { "state": "TODO", "statesRequiringRegistration": ["VIC","NSW"] },
             "sites": { "state": "DONE", "selected": [{ "siteId": 12, "name": "Melbourne", "missing": [] }] } },
  "termsVersion": "savers-business-2026-12", "acceptedTermsVersion": null, "canActivate": false }
```
B.1 details (added in S4, additive):
- `status`: `NOT_STARTED` (nothing done) · `PENDING_VERIFICATION` (some steps done) · `ACTIVE` (activated; stays
  ACTIVE when the terms change) · `SUSPENDED` (by Saveful). Step `state`: `TODO` · `VERIFY` (payout account created,
  Stripe still needs `requirementsDue`) · `DONE`.
- `acceptedTermsVersion`: the version last accepted, or `null`. `≠ termsVersion` while `ACTIVE` → the client asks for
  re-acceptance (`POST activate`); listing writes answer `SAVERS_TERMS_REQUIRED` until then (S5).
- `businessDetails.missing` ⊂ `name, address, abn`. `sites.selected[].missing` ⊂ `geolocation, timezone,
  collectionHours, collectionInstructions, state, market, saversOff`; the step is `DONE` when ≥ 1 site is selected
  and every selected site has `missing: []`. `statesRequiringRegistration` = states of the selected sites; food
  safety is `DONE` with a declaration, insurance confirmed and a registration for each of those states.
- `canActivate`: all steps `DONE`, market live, not suspended, and the current terms not yet accepted.
- `PUT sites`: replaces the list (`[]` allowed); every site must be in the organisation (else 404
  `SAVERS_FORBIDDEN_SITE`) with Savers switched on (else 403 `SAVERS_MODULE_OFF`); activation never switches modules.
- `POST activate` errors: 400 `SAVERS_TERMS_REQUIRED` (`accepted` not true or old `termsVersion`; `details.termsVersion`
  = current), 409 `SAVERS_MARKET_NOT_LIVE`, 409 `SAVERS_PAYOUT_NOT_READY`, 400 with `details.incompleteSteps`, 403
  when suspended. Same terms again → 200, no change. `food-safety`, `sites` and `activate` all return the `GET` shape.
- Who: `GET` any business role of the organisation (incl. view-only Enterprise Admin); writes head office only (403;
  view-only → 403 `SAVERS_VIEW_ONLY`); charity, farmer-consumer, driver → 404. No paid plan needed.
- `stripe-return`: `target` ∈ `APP|PORTAL`, `result` ∈ `RETURN|REFRESH`, no other parameters (400); 429 above 30
  per minute per IP.

### B.2 Products (My Products, B04A/B04B/B04C)
- `GET /savers/products?kind=BAG|ITEM&siteId=&q=&page=&pageSize=` → rows `{ id(publicId), kind, name, description,
  categoryKey, foodType, imageUrl, referencePriceMinor, saverPriceMinor, netWeightKg, storage, allergens,
  mayContainAllergens, typicalContents, scope, siteId, lastListedAt }`
  (S3: `siteId` given → ORG products + SITE products of that site; omitted → ORG products + SITE products of every
  site in the caller's reach. `q` searches name, description and SKU, case-insensitive. Order: `lastListedAt` desc
  (never-listed last), then most recently updated. Archived products never appear.)
- `GET /savers/products/:id?siteId=` → product + `stock: { siteId, onHandUnits, listedSavers, listedSellMore,
  offeredConnect, notListed, onHandKg }` (B04C)
  (S3, additive: the product also carries `dietary, storageNotes, itemsPerCarton, cartonsPerPallet, sku, gtin,
  createdAt, updatedAt`. Stock site: a SITE product's own site; an ORG product uses `siteId`, else the token's site
  when in reach, else the only site in reach, else `stock: null`. Stock tracking is optional (R-PRD-03): with no stock
  record `onHandUnits`, `notListed` and `onHandKg` are `null` and only the listed counts are numbers.)
- `POST /savers/products`, `PATCH /savers/products/:id`, `DELETE /savers/products/:id` (archive)
  (S3, additive. POST body: `{ kind, scope: "ORG"|"SITE", siteId? (SITE only), name, description, categoryKey,
  foodType, storage, imageUrl?, typicalContents?[] (bags only), allergens?[], mayContainAllergens?, dietary?[],
  storageNotes?, netWeightKg?, itemsPerCarton?, cartonsPerPallet?, sku?, gtin?, referencePriceMinor?,
  saverPriceMinor? }` → 201 with the GET `:id` shape. PATCH: the same fields except `kind`, `scope`, `siteId`, all
  optional; nullable fields accept `null` to clear → 200 with the GET `:id` shape. DELETE → 204.)
- `POST /savers/products/photos` `{ contentType }` → `{ uploadUrl, url }` (S3: presigned S3 PUT, 5 minutes; PUT
  the file to `uploadUrl`, then save `url` as `imageUrl`. JPEG, PNG, WebP, HEIC/HEIF.)
- `POST /savers/products/import` (multipart CSV, web) → `{ jobId }`; `GET /savers/products/import/:jobId` →
  `{ status, rowsOk, rowsFailed, errors: [{row, field, code}] }`. CSV columns: `kind,name,description,category,
  foodType,referencePrice,saverPrice,netWeightKg,storage,allergens(;),dietary(;),sku,gtin,scope`.
  (PB1: multipart field `file` (UTF-8 CSV ≤ 2 MB, else 413), optional field `siteId` (required when any row is SITE;
  an empty `scope` = SITE with `siteId`, else ORG), optional `Idempotency-Key` (uuid; the same key and file → the same
  `jobId`, another file → 409 `SAVERS_IDEMPOTENCY_CONFLICT`) → **202** `{ jobId }`. Checked up front (400): columns
  exactly these (any order, case-insensitive), 1–2,000 rows. Who: site admin or above, not view-only (403
  `SAVERS_VIEW_ONLY`); SITE rows need `siteId` in reach (404 `SAVERS_FORBIDDEN_SITE`); ORG rows need head office (403).
  Values: `kind` BAG|ITEM; `category` a taxonomy key (`SANDWICHES_WRAPS`); `foodType`/`storage` enum names (spaces
  and case ignored); prices in currency units (`12.50`, an optional `$`) → minor units; lists `;`-separated.
  Each row is validated like `POST /savers/products` and created on its own. Status → `{ jobId, status: QUEUED|RUNNING|
  COMPLETED|FAILED, rowsTotal, rowsOk, rowsFailed, errors: [{row, field, code}], createdAt, finishedAt }`: `row` = file
  line (header = 1), `field` = CSV column or null, `code` = `REQUIRED`, `INVALID` or a §I code (e.g.
  `SAVERS_INVALID_PRICE`); up to 2,000 errors kept. Poll every 2 s until COMPLETED/FAILED. Another organisation's or
  site's job → 404.)
- `GET /savers/taxonomy` → `{ categories: [{key,label}], foodTypes, foodDateTypes: ["USE_BY","BEST_BEFORE","NOT_APPLICABLE"], storageKinds, allergens: [{key,label}],
  dietary: [{key,label}], standardImages: [{categoryKey, url}] }` (market-aware).
  (S3: `?siteId=` picks the market; without it, the organisation's market. Allergen keys are upper case, e.g.
  `GLUTEN`, `TREE_NUTS`; products store these keys. `standardImages` lists only categories that have an image.
  S14b: every category has one; use its `url` as `imageUrl`.)
- `customCategory` (string ≤ 40 or null; added 25 Dec 2026): the business's own words for category `OTHER`. Optional on
  product, listing and recurring-rule create/PATCH and returned by them. Kept only while `categoryKey` is `OTHER`, else
  null; left out = the product's. Insights, filters and the consumer API still use `OTHER`. `GET /savers/taxonomy`
  returns `customCategoryMaxLength: 40`: show the field only when it is there (older servers refuse it).

### B.3 Listings (B05–B10)
- `POST /savers/listings/estimate` `{ siteId, kind, referencePriceMinor, saverPriceMinor }` →
  `{ savingMinor, savingPct, estimatedBusinessShareMinor, commissionBps, estimatedFeeMinor }` (pure, no write)
- `POST /savers/listings` (create **draft**) body:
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
- `GET /savers/listings/:id` → full listing + `{ sold, reserved, remaining, withdrawn, derivedStatus }`
- `POST /savers/listings/:id/publish` `{ declarationAccepted: true, termsVersion }` → LIVE or SCHEDULED (R-LST-07)
- `GET /savers/listings?siteId=&tab=ACTIVE|SCHEDULED|PAUSED|SOLD_OUT|ENDED&page=` (B09)
- `PATCH /savers/listings/:id` `{ saverPriceMinor?, quantityTotal?, version }` (B10 Save Changes; optimistic lock)
- `POST /savers/listings/:id/pause` · `/resume` · `/withdraw-unsold` · `/duplicate` (→ new draft)
- `POST /savers/listings/:id/relist` (B16; body = new price/qty/window/dates + declaration) → new listing
- `POST /savers/listings/:id/donate` (B16/B10) `{ units, weightKg, pickupFrom, pickupBy, declarationAccepted }`
  → `{ foodListingId }` (Connect)
- `POST /savers/listings/:id/close` `{ outcome: "DISCARDED"|"WITHDRAWN_TO_RETAIL"|"OTHER", note? }` (No Longer Available)
- relist, donate and close also take optional `noShowUnitsConfirmed` (S11a, see B.3 remaining-food details)
- `GET /savers/listings/:id/remaining` (B16) → `{ remaining, eligibleForRelist, eligibleForDonate, noShowUnits }`
- Recurring: `GET/POST/PATCH/DELETE /savers/recurring-rules`; `POST /savers/listings/:id/confirm` (recurring confirm)
- Bulk: `POST /savers/listings/bulk` `{ siteId, collectionStart, collectionEnd, items: [{productId, saverPriceMinor,
  referencePriceMinor, quantityTotal, foodDateType, foodDate}], declarationAccepted, termsVersion }` →
  `{ created: [...], errors: [{index, code}] }` (all-or-nothing per row, not per batch)
- Site defaults: `GET/PUT /savers/sites/:siteId/settings` `{ defaultWindowStartLocal, defaultWindowEndLocal,
  collectionInstructions, collectionHours }`


B.3 details (added in S5, additive):
- **Ids**: `:id` and `id` are the listing's public id (cuid); `productId` is the product's public id.
- **Create** fills any product field left out from `productId` (name, description, categoryKey, foodType, imageUrl,
  allergens, mayContainAllergens, dietary, typicalContents, storage, both prices). Required otherwise: `siteId, kind,
  name, description, categoryKey, foodType, storage, referencePriceMinor, saverPriceMinor, quantityTotal,
  collectionStart, collectionEnd, foodDateType`; items also `allergens` (`[]` = "None"). `availableFrom` null/absent =
  now. `foodDate` is the site-local `YYYY-MM-DD` (null for `NOT_APPLICABLE`); `foodDateTime` is a site-local
  `"HH:mm"` use-by time, null = the market rule (AU 23:59). `saveAsProduct` is stored on the draft and applied at
  publish (creates a SITE product, or updates the listed one; head office only for shared library products).
  Creates a `DRAFT`; static rules are checked at create (prices, quantity, window, use-by), the rest at publish.
- **Listing response** (`GET :id`, and every write): `{ id, siteId, productId, kind, name, description, imageUrl,
  categoryKey, foodType, allergens, mayContainAllergens, dietary, typicalContents, storage, instructions,
  referencePriceMinor, saverPriceMinor, currency, savingMinor, savingPct, quantityTotal, sold, reserved, withdrawn,
  remaining, maxPerCustomer, batchNumber, availableFrom, collectionStart, collectionEnd, foodDateType, foodDate,
  foodDateTime, status, derivedStatus, pausedReason, saveAsProduct, publishedAt, endedAt, version, warnings,
  createdAt, updatedAt }`. `status` ∈ `DRAFT|SCHEDULED|LIVE|PAUSED|SOLD_OUT|ENDED|WITHDRAWN|REMOVED`; `derivedStatus`
  = `status`, or `PARTIALLY_SOLD` for LIVE with sold > 0 and remaining > 0. `pausedReason` ∈
  `BUSINESS|MODULE_OFF|ADMIN_SUSPENDED|STORE_CLOSED`. `remaining = quantityTotal − sold − reserved − withdrawn`.
  `warnings` may contain `OUTSIDE_COLLECTION_HOURS` (R-LST-03 warns, never blocks).
- **List** rows: `{ id, siteId, kind, name, imageUrl, categoryKey, referencePriceMinor, saverPriceMinor, currency,
  quantityTotal, sold, reserved, withdrawn, remaining, availableFrom, collectionStart, collectionEnd, status,
  derivedStatus, pausedReason, version }` + `pagination`; `pageSize` ≤ 100 (default 25); `siteId` optional (every
  site in reach); `tab` default `ACTIVE`, plus `DRAFT` for unpublished drafts. Order: ACTIVE/PAUSED/SOLD_OUT by
  collectionEnd ascending, SCHEDULED by availableFrom, ENDED newest first, DRAFT last edited first.
- **Publish** → `LIVE` (availableFrom ≤ now) or `SCHEDULED`. Errors: 400 `SAVERS_DECLARATION_REQUIRED`,
  `SAVERS_TERMS_REQUIRED` (old `termsVersion`, or the organisation has not accepted the current terms), rule codes,
  `SAVERS_INVALID_WINDOW` when the window is over; 403 `SAVERS_NOT_ACTIVATED` (organisation not ACTIVE/suspended, or
  the site not selected in B00), `SAVERS_MODULE_OFF`; 409 `SAVERS_MARKET_NOT_LIVE`, `SAVERS_PAYOUT_NOT_READY`,
  `SAVERS_INSUFFICIENT_STOCK` (tracked product), or not a draft. The same R-LST-10 gate applies to resume and to
  edits of published listings.
- **PATCH**: published listings accept only `saverPriceMinor`, `quantityTotal` (+ `version`); drafts accept every
  create field except `siteId, productId, kind`. 409 `SAVERS_VERSION_CONFLICT` (`details.version` = current), 400
  `SAVERS_QTY_BELOW_COMMITTED` (`details.minimum` = sold + reserved + withdrawn). A quantity equal to that minimum makes
  the listing `SOLD_OUT`; raising it again makes it `LIVE`.
- **pause** (LIVE/SCHEDULED/SOLD_OUT → PAUSED, reason BUSINESS) · **resume** (re-checks R-LST-10, window, use-by; 403
  when Saveful paused it, `ADMIN_SUSPENDED`) · **withdraw-unsold** (R-LST-32: `withdrawn` absorbs every unsold,
  unreserved unit, `quantityTotal` is unchanged; `WITHDRAWN` if nothing was sold or reserved, else `ENDED`) ·
  **duplicate** (201, a new DRAFT with the same fields; edit the times before publishing). All return the listing.
- **estimate** needs the site in reach and its market LIVE (409 `SAVERS_MARKET_NOT_LIVE`); `estimatedFeeMinor` =
  round(saver × estimatedFeeBps / 10000 + estimatedFeeFixedMinor).
- **Who**: anyone who may list at the site (owner, head office, SITE_ADMIN and STAFF at their sites); view-only
  Enterprise Admin reads only (403 `SAVERS_VIEW_ONLY`); out of reach or another organisation → 404 (create:
  `SAVERS_FORBIDDEN_SITE`); charity, farmer-consumer and driver → 404. No paid plan needed. Not cached.

**B.3 remaining-food details (S11a, B16, SPEC §10.1, R-LST-22, R-CON-01/02).** Same JWT, reach and "Who" rules as the
other listing routes (writes: view-only → 403 `SAVERS_VIEW_ONLY`). Not cached.
- **Units.** `remaining` is the listing's `remaining`. `noShowUnits` = units on the listing's `NO_SHOW` orders not yet
  moved on. Relist, donate and close take remaining units first; no-show units join only with
  **`noShowUnitsConfirmed: true`** (optional boolean, default false: "I have checked it is still available and
  safe"). Each unit can be moved once: remaining units count into `withdrawn`, no-show units are remembered. Food of
  paid orders awaiting or collected is never offered. Fewer units than asked → 409 `SAVERS_INSUFFICIENT_STOCK
  { listingId, available }` (`available` counts no-show units only when confirmed). A draft, or a listing Saveful
  removed → 409 `SAVERS_REMAINING_NOT_ELIGIBLE { status }`.
- **`GET :id/remaining`** → 200 `{ remaining, eligibleForRelist, eligibleForDonate, noShowUnits }`.
  `eligibleForRelist` = the collection window has ended and `remaining + noShowUnits > 0`. `eligibleForDonate` =
  `remaining + noShowUnits > 0` and Saveful Connect is on for the site (allowed while the listing is still live or
  paused too). Both false for a draft or a removed listing. Fixture `business/listing-remaining.json`.
- **`POST :id/relist`** body `{ referencePriceMinor, saverPriceMinor, quantityTotal, availableFrom?, collectionStart,
  collectionEnd, foodDateType, foodDate?, foodDateTime?, declarationAccepted, termsVersion, noShowUnitsConfirmed? }`
  → 201 the **new** listing (listing response), created and published in one step: `LIVE`, or `SCHEDULED` when
  `availableFrom` is later (null/absent = now). Food details (product, name, description, category, food type, image,
  allergens, dietary, contents, storage, instructions, batch) come from the ended listing; `maxPerCustomer` is kept,
  capped at the new quantity. `quantityTotal` units are taken from the ended listing. Fresh declaration (R-LST-07).
  Errors: as **create** and **publish** (400 `SAVERS_DECLARATION_REQUIRED`, `SAVERS_TERMS_REQUIRED`, rule codes,
  `SAVERS_INVALID_WINDOW` for a window already over; 403 `SAVERS_NOT_ACTIVATED`, `SAVERS_MODULE_OFF`; 409
  `SAVERS_MARKET_NOT_LIVE`, `SAVERS_PAYOUT_NOT_READY`, `SAVERS_INSUFFICIENT_STOCK`), plus 409
  `SAVERS_REMAINING_NOT_ELIGIBLE { collectionEnd }` before the window has ended. The new listing's
  `savers.listing.published` event has `isRelist: true` (R-LST-22). Fixture `business/listing-relist.json`.
- **`POST :id/donate`** body `{ units, weightKg?, pickupFrom, pickupBy, declarationAccepted, noShowUnitsConfirmed? }`
  + header **`Idempotency-Key`** (uuid, required; 400 otherwise) → 201 `{ foodListingId }`, the id of a new Saveful
  Connect listing (charities see it like any other). `units` 1–999; `weightKg` (kg, up to 3 decimals) defaults to
  units × the product's net weight and is required (400) when that is not known; `pickupBy` after `pickupFrom` and in
  the future (400 `SAVERS_INVALID_WINDOW`), and not after a use-by (400 `SAVERS_WINDOW_AFTER_USE_BY`);
  `declarationAccepted` must be true (400 `SAVERS_DECLARATION_REQUIRED`: the retailer confirms the food, quantity /
  weight, collection and fresh food safety). Saveful Connect off for the site → 403 `SAVERS_MODULE_OFF
  { module: "CONNECT" }`; the site has no location → 400. The Connect listing is prefilled with the site's address and
  location, the food name and category, the weight, allergens, storage, instructions and photo; Connect's own rules
  apply. The same key returns the same `{ foodListingId }` (even once nothing is left); if the units were taken while
  it was being created, the Connect listing is cancelled and the call fails with 409 `SAVERS_INSUFFICIENT_STOCK`.
  The Savers listing stays as it was apart from fewer units (a live one becomes `SOLD_OUT` at 0). Donated food is
  counted only when a charity collects it (§10.3 outcome ledger, recipient = the charity). Fixture
  `business/listing-donate.json`.
- **`POST :id/close`** body `{ outcome: "DISCARDED"|"WITHDRAWN_TO_RETAIL"|"OTHER", note?, noShowUnitsConfirmed? }`
  (`note` ≤ 500 chars, kept for the business and Saveful) → 200 the listing: every remaining unit (and confirmed
  no-show unit) is taken off and recorded once with that outcome (`OTHER` is recorded as unconfirmed); a listing
  still open is ended (`WITHDRAWN` if nothing was sold or reserved, else `ENDED`). Nothing left → 409
  `SAVERS_INSUFFICIENT_STOCK { listingId, available: 0 }`. Fixture `business/listing-close.json`.

**B.3 recurring details (S14a, SPEC §5.8).** Same JWT, reach and "Who" as listings (writes: view-only → 403
`SAVERS_VIEW_ONLY`; other organisation / out of reach / deleted → 404). Not cached. Weekdays and times are **site-local**
and stay put across daylight saving.
- **Rule body** (`POST /savers/recurring-rules`): the B.3 create body without `availableFrom, collectionStart,
  collectionEnd, foodDate, batchNumber, saveAsProduct` (fields left out come from `productId` at each generation, so
  product edits flow through), plus `daysOfWeek: ["MON".."SUN"]` (1–7, unique), `windowStartLocal`, `windowEndLocal`
  (`"HH:mm"`; an end at or before the start ends the next day), `availableFromLocal?` (`"HH:mm"` on the day; null/absent
  = as soon as published), `foodDateOffsetDays?` (0–30, default 0: food date = collection day + offset; USE_BY/BEST_BEFORE
  only), `autoPublish?` (default false), `declarationAccepted?` + `termsVersion?` (the rule declaration; **required with
  `autoPublish`**, sending it renews it for 7 days), `active?` (default true). `quantityTotal` and `foodDateType` are
  required. The rule is checked like a draft for its next date (same 400 codes as create). Optional header
  **`Idempotency-Key`** (uuid): same key + same body → the same rule; other body → 409 `SAVERS_IDEMPOTENCY_CONFLICT`.
  → 201 the rule. `PATCH /savers/recurring-rules/:id`: any rule field except `siteId, productId, kind` (applies to dates
  not yet generated; turning `autoPublish` on needs a current declaration, else 400 `SAVERS_DECLARATION_REQUIRED`)
  → 200 the rule. `DELETE` → 204 (no more listings; its drafts still awaiting confirmation are removed).
  `GET /savers/recurring-rules?siteId=&page=&pageSize=` → `{ rows, pagination }` (newest first); `GET …/:id` → the rule.
- **Rule response**: `{ id, siteId, siteTimezone, productId, kind, name, description, categoryKey, foodType, imageUrl,
  allergens, mayContainAllergens, dietary, typicalContents, storage, instructions, referencePriceMinor, saverPriceMinor,
  quantityTotal, maxPerCustomer, foodDateType, foodDateOffsetDays, foodDateTime, daysOfWeek, windowStartLocal,
  windowEndLocal, availableFromLocal, autoPublish, declarationRenewedAt, declarationExpiresAt, autoPublishBlocked, active,
  nextOccurrence: { date, collectionStart, collectionEnd, generateAt } | null, lastOccurrence: { date, status:
  PENDING|AWAITING_CONFIRMATION|PUBLISHED|SKIPPED, reason, listingId } | null, createdAt, updatedAt }`. Food fields show
  the rule's value, else the product's. `autoPublishBlocked` = auto-publish is on but the declaration is 7+ days old (or
  the terms changed): listings then wait for confirmation. `lastOccurrence.reason`: `NOT_CONFIRMED`, `RULE_DELETED`,
  `MISSED`, `DECLARATION_EXPIRED`, or the `SAVERS_*` code that stopped generation or auto-publish (e.g.
  `SAVERS_NOT_ACTIVATED`, `SAVERS_INSUFFICIENT_STOCK`). Fixture `business/recurring-rules.json`.
- **Generation**: 24 h before each window starts the rule makes a **DRAFT** through the normal create path (one per rule
  and day, never two). With `autoPublish` and a declaration under 7 days old it is published at once (declaration kind
  `RECURRING`, by the user who renewed it); otherwise the business gets push `SAVERS_RECURRING_CONFIRM` (`data`:
  `listingId, ruleId, siteId, reason: CONFIRM|DECLARATION_EXPIRED|AUTO_PUBLISH_FAILED`). A site that cannot sell
  (R-LST-10) gets no draft and no push (`lastOccurrence.reason` says why). A draft not confirmed by the end of its window
  is deleted (it was never public) and the day is `SKIPPED`.
- **`POST /savers/listings/:id/confirm`** body = publish body `{ declarationAccepted, termsVersion }` → 200 the listing
  (`LIVE`/`SCHEDULED`), exactly as publish (same errors). Only for a recurring draft awaiting confirmation, else 409.
  A skipped (deleted) draft → 404. Fixture `business/recurring-confirm.json`.
- **Listing response additions**: rows and detail carry `awaitingConfirmation` (a recurring draft to confirm); the
  detail also carries `recurringRuleId` (rule id or null).

**B.3 bulk details (S14b).** `POST /savers/listings/bulk` with header **`Idempotency-Key`** (uuid, required; 400
otherwise). Same "Who" as publish. `items` 1–50 rows of saved products (`productId`); each row is created and
published through the normal create + publish path (product details, the site's default `collectionInstructions`, the
shared window, the row's prices, quantity and food date) and is **all or nothing**: a failed row leaves nothing.
Whole-request errors (nothing created): 400 validation / `SAVERS_DECLARATION_REQUIRED` / `SAVERS_TERMS_REQUIRED`, 403
`SAVERS_VIEW_ONLY` / `SAVERS_NOT_ACTIVATED` / `SAVERS_MODULE_OFF`, 404 `SAVERS_FORBIDDEN_SITE`, 409
`SAVERS_MARKET_NOT_LIVE` / `SAVERS_PAYOUT_NOT_READY`. Otherwise **200** `{ created: [listing response…] (request order),
errors: [{ index, code, message }] }` where `code` is a §I code (`SAVERS_INVALID_PRICE`, `SAVERS_INSUFFICIENT_STOCK`, …),
`NOT_FOUND` (product) or `INVALID` (other validation). Same key + same body → the same result (no new listings); other
body → 409 `SAVERS_IDEMPOTENCY_CONFLICT`; a request still being processed → 409 (retry the same key shortly).
Fixture `business/listings-bulk.json`.

**B.3 site settings details (S14b).** `GET /savers/sites/:siteId/settings` (anyone with the site in reach, incl.
view-only) → `{ siteId, siteTimezone, defaultWindowStartLocal, defaultWindowEndLocal, collectionInstructions,
collectionHours: { days: ["MON"..], start: "HH:mm", end: "HH:mm" } | null, updatedAt }`. Values are the Savers defaults
when saved, else the site's own collection hours and instructions (`updatedAt` null = nothing saved yet). Prefill B06
with them. `PUT` (site admin or above for that site; STAFF 400; view-only 403 `SAVERS_VIEW_ONLY`) takes the same four
fields, partial; `null` clears back to the site's value → 200 as GET. Savers `collectionHours` also drive the
`OUTSIDE_COLLECTION_HOURS` warning. Saving never changes the site's Connect settings. Fixture `business/site-settings.json`.

### B.4 Store closure (B10.1)
- `GET /savers/sites/:siteId/close-preview` → `{ ordersToRefund: [{orderId, reference, shortRef, lines, grossMinor}],
  listingsToPause: [{id, name}], feeChargedToBusinessMinorEstimate }`
- `POST /savers/sites/:siteId/close-today` `{ reason: "CLOSING_EARLY"|"RAN_OUT"|"EMERGENCY"|"OTHER", note? }`
  (Idempotency-Key) → `{ refundedOrders, pausedListings }`

**B.4 details (S9b).** Business JWT; `SAVERS_ENABLED` off → 404. Not cached.
- **Who (R-PERM-04):** SITE_ADMIN or above at a site in reach: the org owner / ORG_ADMIN (non-enterprise), Enterprise
  Super Admin, Group / Cluster / Site Admin, or a user with site role SITE_ADMIN at that site. Staff → 403; view-only
  Enterprise Admin → 403 `SAVERS_VIEW_ONLY`; out of reach → 404 `SAVERS_FORBIDDEN_SITE`.
- **Today** is the site's local date. **ordersToRefund:** paid orders still awaiting collection whose window starts
  today (not fully refunded), window order; `grossMinor` = what the customer gets back. **listingsToPause:** today's
  LIVE, SOLD_OUT, SCHEDULED and PAUSED (by the business) listings: LIVE / SOLD_OUT / PAUSED become `PAUSED` with
  `pausedReason: STORE_CLOSED`, SCHEDULED become `WITHDRAWN`; one paused by Saveful or module-off is left as it is.
  **feeChargedToBusinessMinorEstimate:** Σ per order of `round(fee × refund / gross)` with the actual fee (R-PAY-04).
- **close-today:** `reason` required (400 otherwise), `note` optional ≤ 500 chars (kept for the business and Saveful,
  never sent to customers); `Idempotency-Key` uuid required (400). One transaction (R-CLS-01): listings paused /
  withdrawn, then each order `CANCELLED_BY_BUSINESS` (`savers.order.cancelled` with `by: BUSINESS`, `reason` = the
  reason code) and its full refund queued; the business pays each refund's fee share (a business charge, netted from
  later payouts). Units of the cancelled orders go back to the paused listings, so nothing sells again until the
  business resumes them (R-CLS-02). Response 200 `{ refundedOrders, pausedListings }` (counts). **Once per site and
  local day:** a repeat with any key returns the first result and changes nothing. Socket `order.cancelled` per order
  (`by: BUSINESS`) and `listing.updated`; no business push.

### B.5 Collections (B11–B15)
- `GET /savers/collections?siteId=&date=YYYY-MM-DD` →
```json
{ "siteTimezone": "Australia/Melbourne", "justCollected": [{ "orderId": "…", "shortRef": "#B9F1",
    "lines": [{ "name": "Chicken Sandwich", "quantity": 1 }], "collectedAt": "…", "method": "CONSUMER_SWIPE" }],
  "awaiting": [{ "windowStart": "…", "windowEnd": "…", "orders": [{ "orderId": "…", "shortRef": "#A7D4",
      "lines": [...], "paymentStatus": "PAID", "giftOrNominee": false }] }],
  "afterWindow": { "inGrace": [{ "orderId", "shortRef", "lines", "graceEndsAt", "windowStart", "windowEnd" }],
    "noShows": [{ "orderId", "shortRef", "lines", "windowStart", "windowEnd", "listingId" }] },
  "counts": { "awaitingOrders": 7, "itemsToPrepare": 11 } }
```
- `GET /savers/collections/preparation?siteId=&date=` (B12) → `{ orders, items, windows: [{windowStart, windowEnd,
  items, products: [{name, quantity, kind, imageUrl}]}] }`
- **SG1 (additive).** Every line and product in B.5 also has `kind` (`BAG`|`ITEM`) and `imageUrl` (the listing's picture or null),
  also on the verified order (B14, B15). `noShows[].listingId` opens Remaining Food (B16) for the first line.
- `POST /savers/collections/verify-code` `{ siteId, code }` → order summary (B14) or error (R-COL-03)
- `POST /savers/orders/:orderId/handover` `{ siteId }` (Idempotency-Key) → `{ status: "COLLECTED", collectedAt }` (B14→B15)
- `POST /savers/orders/:orderId/allow-late` `{ minutes: 15|30|60 }` (B11.1)
- No customer PII in any of these responses (R-COL-11).

**B.5 details (S8a).** Business JWT; `SAVERS_ENABLED` off → 404; a site outside the caller's reach → 404
`SAVERS_FORBIDDEN_SITE`; view-only on a write → 403 `SAVERS_VIEW_ONLY`. Never cached. `orderId` is the order public id;
`shortRef` is `#` + the last 4 of the order reference.
- **View** (`GET /savers/collections`): `date` = local date at the site (default today there); covers paid orders whose
  window starts that day. `justCollected`: collected in the last 30 min. `awaiting`: grouped by window, only while
  the order can still be redeemed (now ≤ `lateUntil` or window end). `inGrace`: past that, `graceEndsAt` = deadline +
  the market's no-show grace. `noShows`: marked no-show. `counts` cover every awaiting order of the day.
- **Verify code** (B13, R-COL-03) `{ siteId, code: "6 digits" }` → 200 `{ orderId, shortRef, lines, paymentStatus,
  giftOrNominee, collectionStart, collectionEnd, lateUntil }`. Verifying never redeems. Errors: 400
  `SAVERS_CODE_INVALID`; 400 `SAVERS_CODE_WRONG_SITE` (live code for another site of the same business); 429
  `SAVERS_CODE_LOCKED { lockedUntil }` (5 invalid or wrong-site codes in 10 min lock the site's code entry for 15 min);
  a matched order not redeemable now → its state error (409, see C.4).
- **Handover** (B14 "Hand over food", R-COL-04) `{ siteId }` + `Idempotency-Key` (uuid, required) → 200 `{ status:
  "COLLECTED", collectedAt }`; does not need a prior verify; method `RETAILER_CODE`, so the food recipient is asked to
  acknowledge receipt (C.4). State errors as C.4; an order of another site → 404 `SAVERS_FORBIDDEN_SITE`.
- **No-show** (S8b, R-ORD-30): an awaiting order not collected by window end (or its late time) + the market's
  no-show grace (AU 30 min) becomes `NO_SHOW`: it moves to `afterWindow.noShows`, its code stops working, and every
  later swipe, code check, handover or allow-late gets 409 `SAVERS_NO_SHOW_FINAL`. The business is still paid.
- **Allow late** (B11.1, R-ORD-31) `{ minutes: 15|30|60 }` → 200 `{ orderId, lateUntil }`, `lateUntil` = later of now
  and window end + minutes. Only extends: an order already allowed at least that late returns its current
  `lateUntil`. Awaiting orders only; otherwise the state error (409).

### B.6 Issues (B24) and recalls
- `GET /savers/issues?status=OPEN|RESOLVED&siteId=` → `{ id, orderShortRef, lines, reason, details, photoUrls,
  reportedAt, proposedRefundMinor, status, businessReply }`
- `POST /savers/issues/:id/reply` `{ message }` · `POST /savers/issues/:id/accept-refund`
- `POST /savers/recalls` `{ batchNumber, productId?, reason, instructions }` → `{ affectedOrders, removedListings }`

**B.6 details (S11c, R-ORD-33..36; additive).** Business JWT, SPEC §2: SITE_ADMIN or above (head office, group /
cluster / site enterprise admins, a site's SITE_ADMIN) at the issue's site or the recalled sites; STAFF → 403. The
view-only Enterprise Admin reads issues in its reach but cannot reply, accept or recall (403 `SAVERS_VIEW_ONLY`).
Another organisation's issue or a site out of reach → 404. The consumer's contact details and ref are never returned.
- `GET /savers/issues` is paginated (`page`, `pageSize` ≤ 100, default 25), newest first: `{ rows, pagination: { page,
  pageSize, total, totalPages } }`. `status=OPEN` = not yet resolved (any of OPEN, AWAITING_BUSINESS, AWAITING_ADMIN);
  no `status` = all. Row: `{ id, orderId, orderShortRef: "#XXXX", siteId, lines: [{ name, quantity }], reason,
  details, photoUrls (presigned, 15 minutes), reportedAt, proposedRefundMinor|null, currency, status, businessReply|null,
  businessRepliedAt|null, businessAcceptedAt|null, proposedRefundPercent|null (SG1: whole percent of what the customer
  paid), outcome: FULL_REFUND|PARTIAL_REFUND|NO_REFUND|null, refundMinor|null, resolvedAt|null (SG1: once RESOLVED) }`. `status`: `OPEN` (just reported) → `AWAITING_BUSINESS` (Saveful
  proposed a refund) → `AWAITING_ADMIN` (business replied or accepted; Saveful decides) → `RESOLVED`. `reason`: see C12.2.
- `reply` `{ message }` (1–1000): while `OPEN` or `AWAITING_BUSINESS` → `AWAITING_ADMIN`; 200 the row. Otherwise 409
  `SAVERS_ISSUE_NOT_ACTIONABLE`.
- `accept-refund` (no body): only `AWAITING_BUSINESS` with `proposedRefundMinor` set → `AWAITING_ADMIN` with
  `businessAcceptedAt`; 200 the row; a repeat returns it. No proposal, or resolved → 409 `SAVERS_ISSUE_NOT_ACTIONABLE`.
  Saveful pays the refund when it resolves the issue (§E resolve).
- Recall: the batch's listings that have not ended (at the sites the caller manages; only `productId`'s, a product public id, when
  given) become `REMOVED`; paid orders with a line of the batch are alerted (`savers.recall.issued`); those still
  awaiting collection are cancelled with a full refund (`savers.order.cancelled` too; refund reason RECALL). Response
  also has `recallId` and `cancelledOrders`. Blank `reason` → 400 `SAVERS_REASON_REQUIRED`; unknown product → 404.
  Audited. A second recall of the same batch removes nothing more and alerts again.

### B.7 Insights & payments (B17–B23) — same query layer feeds D01–D03
Common query: `?siteId=<id|all>&from=YYYY-MM-DD&to=YYYY-MM-DD&state=&categoryKey=&kind=BAG|ITEM|ALL&groupId=&clusterId=&territoryId=`
(structure filters for enterprise orgs only, R-RPT-14; a non-enterprise org → 400 `SAVERS_ENTERPRISE_ONLY`, another org's id → 404).
- `GET /savers/insights/overview` (B17) → `{ salesMinor, retailValueSoldMinor, soldUnits, listedUnits,
  sellThroughPct, bagsSold, itemsSold, topSellers: [names], uniqueBuyers, repeatPct, netEarningsMinor, donatedKg, collectedPct,
  noShowOrders, cancelledOrders }` (last three SG1: orders whose outcome is in the period)
- `GET /savers/insights/weeks` (D01, SG1) → `{ rows: [{ week: "2026-11-09" (Monday), salesMinor, sold, listed }] }`, every week of the
  period, oldest first
- `GET /savers/insights/categories` (D01, SG1) → `{ rows: [{ categoryKey, listed, sold, soldPct, salesMinor }] }`, best first
- `GET /savers/insights/sales-activity?view=DAY|WINDOW` (B18) → `{ listed, sold, soldPct, rows: [{key, listed, sold, soldPct}], best: {key, soldPct} }`
- `GET /savers/insights/types` (B19) → `{ bags: {listed, sold, soldPct, salesMinor, retailValueSoldMinor}, items: {...} }`
- `GET /savers/insights/top-sellers?kind=BAG|ITEM|ALL` (B20, D01) → `rows: [{rank, name, kind, sold, salesMinor, soldPct}]`
- `GET /savers/insights/customers` (B21) → `{ uniqueBuyers, repeatPct, firstTime: {count, pct}, repeat: {count, pct},
  avgPurchasesPerBuyer, avgSpendPerBuyerMinor }`
- `GET /savers/payments?status=` (B22/D02) → `{ netEarningsMinor, totals: {grossMinor, feesMinor, commissionMinor,
  refundsMinor, netMinor}, donatedBySavefulMinor, donationRecipientName, rows: [{ orderId, shortRef, reference,
  siteName, siteTimezone (SG1), date, lines, grossMinor, feeMinor, commissionMinor, commissionBps (SG1: this order's rate),
  adjustmentsMinor, netMinor,
  status: "PROCESSING"|"PAID"|"REFUNDED"|"PARTIALLY_REFUNDED"|"FAILED"|"ADJUSTED", payoutRef }] }`
- `GET /savers/payments/export.csv` · `GET /savers/insights/:section/export.csv` (every D-tab exports)
- `GET /savers/insights/donations` (B23) → `{ totalKg, completedCount, rows: [{ recipientName, foodType, units,
  weightKg, collectedAt }] }`
- `GET /savers/insights/outcomes` (D01 food by outcome) → `{ soldToCustomersKg, soldToBusinessesKg, donatedKg, mfcRecordedKg }`
- `GET /savers/insights/needs-attention` (D01) → `{ awaitingCollectionNow, listingsEndingWithStock,
  leftoverNotDonated, failedPayouts, issuesToReply }`
- `GET /savers/insights/sites` (D03, multi-site only) → `rows: [{siteId, siteName, state, salesMinor, unitsSold,
  sellThroughPct, collectedPct, foodSavedKg, donatedKg, netEarningsMinor}]`, `summary: { sitesSold, sitesDonated, topSite, lowestSellThroughSite }`

- **S12 details (additive).** Who: SITE_ADMIN or above (their sites), head office (all sites) and the view-only
  ENTERPRISE_ADMIN (its reach); STAFF → 403 (SPEC §2: net earnings are not for staff, and the overview carries them).
  `siteId` outside reach → 404 `SAVERS_FORBIDDEN_SITE`. `from`/`to` are local dates (inclusive); default = the 1st of
  this month → today; at most 366 days; invalid → 400. Period and day/window buckets use the site's timezone for one
  site and the organisation's primary timezone for `siteId=all` (R-RPT-11). Money is for one currency: the market
  currency of the sites in view. `state` = AU state from the site postcode. Percentages are whole numbers (half up).
  Definitions (R-RPT-01..14) live in svforb `src/modules/savers/insights/insights.definitions.ts`.
  - Cohort: listings (root only, published) and orders whose `collectionStart` local date is in the period. Sold =
    PAID/AWAITING_COLLECTION/COLLECTED/NO_SHOW, not fully refunded. `salesMinor` = gross − refunds; a refunded order's
    refund is spread over its lines by value (exact to the cent), so `types`, `kind=` and per-product numbers add up.
  - `overview.topSellers`: up to 3 names, all kinds; `top-sellers` (`kind=BAG` default | `ITEM`): top 10. Rank = sold,
    then sales, then name. Products group by product id, else by name; `name` = the most recent listing's name.
  - `sales-activity`: `view=DAY` rows are always `MON`…`SUN`; `view=WINDOW` keys are local `"HH:mm-HH:mm"` sorted;
    `best` is `null` when nothing was listed (else the highest `soldPct`, earliest key on a tie).
  - `customers.avgPurchasesPerBuyer` has 1 decimal. Buyers are purchasers only (gift recipients and nominees never).
  - `donations` (B23) also returns `pagination` (`?page&pageSize`, default 25, max 100); `rows` newest first;
    `foodType` is the Savers listing's taxonomy `categoryKey` (show its label); `completedCount` = all rows in the period.
  - `payments` (B22/D02) also returns `pagination` (`?page&pageSize`). Rows = orders whose **final outcome** is in the
    period: collected, no-show, or cancelled with a refund; `date` = that moment; newest first. Per row
    `grossMinor + adjustmentsMinor − feeMinor − commissionMinor = netMinor`: `adjustmentsMinor` (≤ 0) = refunds and
    lost chargebacks; `feeMinor` = processing fee the sale bore (Saveful absorbs a fee a full refund leaves uncovered,
    R-PAY-02) + fees charged back for business-caused refunds (R-PAY-04, so `netMinor` can be negative);
    `commissionMinor` = Saveful's share after refunds. `status` (first that applies): `REFUNDED` (fully refunded),
    `FAILED` (payout failed), `PARTIALLY_REFUNDED`, `ADJUSTED` (transfer reversed, chargeback lost, or a fee charged
    back), `PAID` (bank payout paid), else `PROCESSING`. `payoutRef` = bank payout id, else transfer id, else null.
    `totals` and `netEarningsMinor` (= `totals.netMinor`) cover the whole period; `?status=` narrows `rows` only.
    `totals.refundsMinor` = −Σ `adjustmentsMinor`. `donatedBySavefulMinor` = Σ donation of the rows;
    `donationRecipientName` = the latest row's recipient with a donation, else null (hide the line when 0).
  - `GET /savers/payments/export.csv` and every `export.csv` are PB1 (CSV writer `insights/csv.ts` is in S12).
- **PB1 details (additive).** Same callers, filters and errors as the S12 routes above.
  - `prior=true` on `overview`, `customers`, `outcomes`, `sites` adds `prior` = the same object for the previous
    equal-length period (e.g. 1–30 Nov → 2–31 Oct); on `payments` → `prior: { netEarningsMinor, totals,
    donatedBySavefulMinor }`; on `donations` → `prior: { totalKg, completedCount }`. Without `prior=true` there is no key.
  - `outcomes` (kg, 3 decimals, outcome ledger R-MFC-01, `occurredAt` in the period): `soldToCustomersKg` =
    SOLD_TO_CONSUMER, `soldToBusinessesKg` = SOLD_TO_BUSINESS (0 until Sell More), `donatedKg` = DONATED (= overview
    `donatedKg`), `mfcRecordedKg` = DISCARDED + WITHDRAWN_TO_RETAIL + OTHER_UNCONFIRMED (the pathways GET /mfc/insights
    shows for Savers). NO_SHOW is not food and is in none of them.
  - `needs-attention` (counts, as of now; `from`/`to` ignored; site/state/structure/kind/category filters apply):
    `awaitingCollectionNow` = PAID/AWAITING_COLLECTION orders whose window is open now; `listingsEndingWithStock` = LIVE
    listings with units left whose window ends within 2 h; `leftoverNotDonated` = ENDED listings (window ended in the
    last 7 days) with units left not relisted/donated/closed (B16); `failedPayouts` = orders with payout status FAILED;
    `issuesToReply` = customer issues OPEN or AWAITING_BUSINESS.
  - `sites`: 403 `SAVERS_MULTI_SITE_ONLY` when the organisation has one site. Rows = every site in the caller's reach
    (with `groupId`/`clusterId`/`territoryId`, only sites with figures in that structure), each also with `groupName`,
    `clusterName`, `territoryName` (current placement, null when none). `salesMinor`/`unitsSold`/`sellThroughPct` =
    the B17 cohort per site; `collectedPct` = collected / (collected + no-show) orders whose outcome is in the period;
    `foodSavedKg` = SOLD_TO_CONSUMER kg; `donatedKg`; `netEarningsMinor` = B22 net per site. Σ rows = overview totals.
    `sort=SALES` (default) | `SELL_THROUGH` | `FOOD_SAVED`, descending, then name. `summary.topSite` = highest sales
    (null when nothing sold); `lowestSellThroughSite` = lowest sell-through among sites that listed (null when none).
    `summary.collectedPct` (SG1) = all shown sites together.
  - Exports: `text/csv; charset=utf-8`, UTF-8 BOM, first line `# Saveful Savers export · from=… · to=… · …filters`,
    then a header row; `Content-Disposition: attachment; filename="saveful-savers-<section>-<from>-<to>.csv"`
    (`payments` for the payments export). `overview`, `outcomes`, `customers` = `metric,value` rows (the JSON fields);
    `sites` = the rows; `donations` = `collectedAt,recipientName,foodType,units,weightKg`; `listings` = root listings of
    the cohort (`listingId,siteName,name,kind,categoryKey,status,collectionStart,collectionEnd,saverPriceMinor,
    referencePriceMinor,listed,sold,withdrawn`); payments = every row of the period (`status` narrows rows):
    `date,reference,shortRef,siteName,lines ("name × qty; …"),grossMinor,feeMinor,commissionMinor,adjustmentsMinor,
    netMinor,status,payoutRef`. Σ CSV = JSON totals. R-RPT-10: a customers export of fewer than 5 buyers has only
    `uniqueBuyers` (comment `withheld=fewer than 5 buyers`). At most 50,000 rows (comment `truncated=…`). Cells starting
    `= + - @` are prefixed `'`. Unknown section → 404. Excel is built client-side.

### B.8 Modules (D07, enterprise admin)
- `GET /savers/modules` → `{ org: { SAVERS, CONNECT, MFC, SELL_MORE }, sites: [{siteId, name, modules: {…}, monthlyFeeMinor}],
  prices: {...read-only}, monthlyFeeMinor, monthlyFeeFrom: "2027-01-01" }`
- `PUT /savers/modules` `{ org?: {...}, sites?: [{siteId, module, enabled}] }` → recalculated preview (R-MOD-03/04/05)
- Both also return `billingModel: "PLAN"|"MODULES"`, each site's `billingCode` (read-only) and, per site module,
  `offFrom` when a switch-off is scheduled (R-MOD-06). Under MODULES, a paid module turned on returns
  `chargedNowMinor` (the prorated amount invoiced immediately).
- Full response (PB3): `{ billingModel, scope: "SINGLE"|"MULTI"|"ENTERPRISE", currency, timezone,
  org: { SAVERS, CONNECT, MFC, SELL_MORE }, sites: [{ siteId, name, billingCode, modules: { MFC, CONNECT, SAVERS },
  priceKey: MFC|CONNECT|MFC_CONNECT|null, monthlyFeeMinor|null }], sellMore: { enabled, monthlyFeeMinor|null },
  prices: { MFC, CONNECT, MFC_CONNECT, SELL_MORE } (org price each, minor units or null when not set),
  monthlyFeeMinor, monthlyFeeFrom, complete }`. Fees are priced from `monthlyFeeFrom`. `monthlyFeeMinor: null` on a
  line, with `complete: false`, means "price not set" (enterprise before D06 prices), never $0. Read: enterprise
  SUPER_ADMIN or ENTERPRISE_ADMIN (sites limited to reach); write: SUPER_ADMIN only. Non-enterprise org → 403.
  SG1 adds `saversCommission: { rateBps, marketRateBps, agreed }|null` ("18% commission agreed"), `feeLines: [{ priceKey, sites,
  amountMinor, totalMinor }]` ("5 sites × $129 = $645") and `sitesTotalMinor` (without Sell More).
- `POST /billing/modules/switch` `{ confirm: boolean }` (org admin / enterprise SUPER_ADMIN, S16) → `confirm:false`:
  `{ currentMonthlyMinor, newMonthlyMinor, lines[] }` preview; `confirm:true`: `{ billingModel: "MODULES", nextInvoiceOn }`.
- **S16 details (as built).** Both confirm values return 200 with the same body; `type: "PREVIEW"|"SWITCHED"`:
  `{ type, billingModel, startsOn, nextInvoiceOn (= startsOn, "YYYY-MM-DD", 1st of next month, org timezone), currency,
  currentPlan: { name, currency, amountMinor, interval: "month"|"year" }, currentMonthlyMinor, newMonthlyMinor
  (= monthlyFeeMinor), sites[] (= lines[]): { siteId, name, billingCode, priceKey, monthlyFeeMinor, modules: { MFC,
  CONNECT, SAVERS } }, monthlyFeeMinor, complete }`. Amounts are ex. tax; Stripe adds GST as for plans. The plan keeps
  running until `startsOn`; the first module invoice credits the unused part of the plan period. Errors: 403 (not org
  admin / Enterprise Super Admin; `SAVERS_VIEW_ONLY` for Enterprise Admins); 409 `SAVERS_ALREADY_MODULE_BILLING`; 409
  `SAVERS_MODULE_BILLING_UNAVAILABLE` with `details.reason` = `NO_SUBSCRIPTION` | `NOT_CARD_BILLED` (enterprise
  contract invoiced offline) | `TRIALING` | `PAST_DUE` | `NOT_ACTIVE` | `CURRENCY_MISMATCH` | `PRICES_INCOMPLETE`.
  Once on MODULES, plan routes (`POST /billing/trial|checkout|change-plan|preview-change`, cancel pending change) return
  409 `{ error: "MODULE_BILLING_ACTIVE" }`; entitlements (`GET` subscription/entitlements) add `billingModel` and, for
  MODULES, `modules: ["MFC","CONNECT"]` and `maxSites: null` (site switches decide).
- **Under MODULES:** a paid module (MFC/CONNECT) switched **on** (or a dearer price, e.g. MFC → MFC+Connect) is on at
  once and `PUT` returns `chargedNowMinor` (prorated rest of the month, invoiced now; 0 when nothing was charged).
  Switched **off**: the site keeps it until the 1st of next month (`sites[].offFrom.{MFC|CONNECT}` = ISO instant,
  `modules.X` stays true until then), no refund or credit, gone from next month's invoice. Switching it back on before
  then clears `offFrom` and charges nothing. An organisation-level MFC/CONNECT off does the same for every site. PLAN
  organisations behave exactly as before (switches apply at once, no `offFrom`, no `chargedNowMinor`).

### B.9 Business notification preferences
- `GET/PUT /savers/notification-preferences` `{ types: { SAVERS_NEW_ORDER: "PUSH"|"EMAIL"|"BOTH"|"OFF", … } }`
- **S14c details.** The caller's own preferences (any business user; charity/farmer/driver 404). GET returns every type
  of SPEC §9 (default `PUSH`). PUT takes some types and keeps the others → 200 as GET; an unknown type or channel → 400.
  Every business notification honours them: `OFF` nothing, `EMAIL` an email with the same title and text, `BOTH` push and
  email. Monthly statements are always emailed (B.11). Fixture `business/notification-preferences.json`.

### B.10 Saved business payment method (foundation #7)
- `POST /savers/business-payment-method/setup` → `{ clientSecret }` (SetupIntent); `GET` → `{ brand, last4,
  expMonth, expYear } | null`; `DELETE`. UI: BA1 (B00 step "Backup card") and PF2 activation.
- (S4, additive) `GET` answers JSON `null` when nothing is saved; `expMonth`/`expYear` are `null` for direct debit
  (`brand: "au_becs_debit"`). The card appears after Stripe's `setup_intent.succeeded` webhook (poll `GET` for a few
  seconds after confirming). A new method replaces the old one. `DELETE` → 204. Writes head office only (view-only →
  403 `SAVERS_VIEW_ONLY`); `GET` head office or view-only Enterprise Admin.

### B.11 Monthly statements (S13)
- `GET /savers/statements?from=YYYY-MM&to=YYYY-MM` → `rows: [{ id, period, currency, grossMinor, feesMinor,
  commissionMinor, refundsMinor, netMinor, donatedBySavefulMinor }]`
- `GET /savers/statements/:id/export.csv` (UTF-8 BOM). ORG_ADMIN, SUPER_ADMIN, view-only ENTERPRISE_ADMIN.
- **S13 details (additive).** The list also returns `pagination: { page, pageSize, total, totalPages }` (`page`,
  `pageSize` ≤ 100, default 25); newest month first, then currency. `from`/`to` are optional `YYYY-MM` (400
  otherwise). Who: head office (ORG_ADMIN / SUPER_ADMIN) and the view-only Enterprise Admin; others 403; another
  organisation's statement 404. A statement is written by an hourly job once the organisation's local month has
  turned (organisation timezone, else `Australia/Melbourne`), **one per organisation, month and currency** with
  final-outcome orders in that month; its numbers equal B22 for that month and currency, and never change after.
  `id` is the statement's public id. The CSV has one row per order (`date, reference, site, status, grossMinor,
  adjustmentsMinor, feeMinor, commissionMinor, netMinor, donatedBySavefulMinor`) and a last `TOTAL` row equal to
  the JSON totals. Org admins get it by email with the CSV attached (retried hourly for 7 days if sending fails).
  Fixture: `contracts/fixtures/business/statements.json`.

---

## C. svforb internal API for sv1  (`/internal/savers/*`, HMAC + `X-Saveful-Consumer`)

| Method & path | Purpose |
|---|---|
| `GET /internal/savers/discover?lat&lng&radiusKm&q&kind&categories&foodType&businessTypes&collection=NOW\|TODAY\|TOMORROW\|ANY&maxPriceMinor&minSavingPct&useBy&dietary&siteRefs&sort&page` | Cards (R-DSC-02). `q` = search text over listing name, category label and shop name (C02 search box), min 2 chars |
| `GET /internal/savers/listings/:publicId?lat&lng` | Offer detail (C06A/C06B) |
| `GET /internal/savers/sites/:siteRef` | Shop detail + its live offers (favourites C15) |
| `POST /internal/savers/sites/batch` `{ siteRefs }` | Names + live offer counts for favourites |
| `POST /internal/savers/checkout` | Create order + PaymentIntent |
| `POST /internal/savers/orders/:publicId/payment-status` | Server-side PaymentIntent check on app return |
| `GET /internal/savers/orders?scope=ACTIVE\|PAST\|GIFTS&page&pageSize` | My Orders (purchaser + gifts received; nominee orders too; C.7) |
| `GET /internal/savers/orders/:publicId` | Order detail incl. code (only for authorised holder; C.7) |
| `GET /internal/savers/orders/:publicId/status` | Lightweight live status for C10 polling |
| `POST /internal/savers/orders/:publicId/redeem` | Consumer swipe (Idempotency-Key) |
| `POST /internal/savers/orders/:publicId/acknowledge-receipt` | After retailer fallback |
| `POST /internal/savers/orders/:publicId/cancel` `{ reason? }` | C12.1 |
| `GET /internal/savers/orders/:publicId/cancel-preview` | Eligibility + refund amount + cutoff time |
| `POST /internal/savers/orders/:publicId/invites` `{ kind: "NOMINEE"\|"GIFT", recipientName?, message? }` | → `{ inviteId, kind, url, expiresAt }` (sv1 builds the share text around `url`; C.6) |
| `POST /internal/savers/invites/:inviteId/revoke` | |
| `GET /internal/savers/invites/resolve?token=` | Gift/nominee landing (C09) — price never returned for GIFT |
| `POST /internal/savers/invites/accept` `{ token }` · `POST /internal/savers/invites/decline` `{ token }` | C09.1 / C09.2 |
| `POST /internal/savers/orders/:publicId/issues` `{ reason, details, photoUploadIds[] }` | C12.2 → 200 `{ id, orderId, status, reason, reportedAt }` (S11c). `reason`: `NOT_AS_DESCRIBED` (Food not as described), `MISSING_ITEMS`, `QUALITY_OR_SAFETY` (Quality or food safety), `SHOP_CLOSED_OR_NOT_FOUND` (Shop closed or couldn't find my order), `OTHER` (Something else); `details` 1–1000; `photoUploadIds` ≤ 3, optional. Purchaser only, paid orders only (else 404); from payment until `collectionEnd + issueReportWindowHours`, then 409 `SAVERS_ISSUE_WINDOW_CLOSED` (`details.closedAt`). One unresolved issue per order: a repeat returns it. The order's `issue.state` becomes `OPEN` (label `ISSUE_REPORTED`) |
| `POST /internal/savers/uploads/presign` `{ contentType }` | Issue photo upload → 200 `{ uploadId, uploadUrl }` (S11c): PUT the file to `uploadUrl` (5 minutes, same Content-Type; JPEG, PNG, WebP, HEIC/HEIF), then send `uploadId` in `photoUploadIds`. Private to the consumer: another consumer's `uploadId` → 400 |
| `PUT /internal/savers/order-lines/:lineId/rating` `{ score }` | Five-fork rating → `{ lineId, score }` (C.8) |
| `GET /internal/savers/payment-methods` · `DELETE /internal/savers/payment-methods/:id` | Saved cards (Account): `[{ id, brand, last4, expMonth, expYear }]`; built in S7 |
| `POST /internal/savers/consumers/anonymise` | Account deletion (R-SEC-02) → `{ anonymisedAt, cancelledOrders }` (C.9) |

Checkout request/response:
```json
// request
{ "siteRef": "site_12", "lines": [{ "listingId": "ck…", "quantity": 1 }], "fulfilmentType": "SELF_COLLECT",
  "termsAccepted": true, "saveCard": false, "expectedTotalMinor": 600 }
// response 201
{ "orderId": "ck…", "reference": "SV-7K4D2Q", "totalMinor": 600, "currency": "AUD", "savingMinor": 1200,
  "reservationExpiresAt": "…", "payment": { "provider": "STRIPE", "clientSecret": "pi_…_secret_…",
  "customerId": "cus_…", "ephemeralKeySecret": "ek_…", "merchantCountry": "AU" } }
```
`expectedTotalMinor` ≠ server total → 409 `SAVERS_PRICE_CHANGED` with the new total (R-ORD-06).

**C.2 Checkout details (S7a).** Headers: HMAC + `X-Saveful-Consumer` (required; missing → 401 `INTERNAL_AUTH_INVALID`)
+ `Idempotency-Key` (uuid, required; missing or not a uuid → 400). The key is per consumer; same key + same body →
the same `201` (same order, same `clientSecret`); same key + different body → 409 `SAVERS_IDEMPOTENCY_CONFLICT`.
`lines`: 1–10, each `listingId` once, `quantity` 1–99, all at `siteRef`'s shop. The order's collection window is the
overlap of the lines' windows. Errors (`details` in braces):
- 400: validation; `SAVERS_TERMS_REQUIRED { termsVersion }` (`termsAccepted` false); `SAVERS_DELIVERY_NOT_SUPPORTED`;
  `SAVERS_INCOMPATIBLE_LINES` (another shop, or windows do not overlap).
- 409: `SAVERS_INSUFFICIENT_STOCK { listingId, available }` (sold out or fewer left than asked);
  `SAVERS_LISTING_NOT_AVAILABLE { listingId }` (unknown, not live, not yet on sale, ended, shop or market not live);
  `SAVERS_PURCHASE_LIMIT { listingId, limit, alreadyBought }` (listing `maxPerCustomer`, else the market default when
  purchase limits are on; counts this consumer's unpaid, paid, collected and no-show orders);
  `SAVERS_PRICE_CHANGED { totalMinor }`.
- 503 `SAVERS_PAYMENT_FAILED`: the payment provider could not create the payment. The order and its reservation are
  kept until `reservationExpiresAt`; retry with the **same** Idempotency-Key to get the payment sheet.
- `payment.provider` is `STRIPE` when deployed (fixtures show `FAKE`, the test provider). `merchantCountry` = the
  shop's market code. `reservationExpiresAt` = now + the market's reservation TTL (AU 10 min).

**C.3 Payment status and saved cards (S7b).**
- **`POST /internal/savers/orders/:publicId/payment-status`** (HMAC + `X-Saveful-Consumer`, no body, no
  Idempotency-Key: it only reads the provider and applies its state) → 200 `{ orderId, reference, status,
  failureReason }`. `status` is the stored order status (`PENDING_PAYMENT` while the consumer has not paid,
  `AWAITING_COLLECTION` once paid; `PAID` is never returned). `failureReason` is null unless `status` is
  `PAYMENT_FAILED`: `DECLINED` | `CANCELLED` | `EXPIRED` (reservation ran out) | `STOCK_GONE` (paid after expiry with
  the offer gone; refunded in full automatically). A reservation past its expiry is expired by this call. The order
  is confirmed only from the provider's own state (R-ORD-07), so calling this is always safe. Not the caller's order,
  or unknown → 404.
- Checkout with an Idempotency-Key whose order is `PAYMENT_FAILED` (or past its reservation) → 409
  `SAVERS_RESERVATION_EXPIRED { orderId }`: back to the offer, new key.
- **`GET /internal/savers/payment-methods`** → 200 `[{ id, brand, last4, expMonth, expYear }]` (a plain array, not
  paginated: a consumer's own saved cards, newest first as the provider lists them; `[]` before the first checkout).
  **`DELETE /internal/savers/payment-methods/:id`** → 204; an id that is not one of the caller's cards → 404.

**C.4 Collection (S8a).** HMAC + `X-Saveful-Consumer`. An order the consumer neither bought nor holds a collection
authorisation for → 404.
- **`GET /internal/savers/orders/:publicId/status`** → 200 `{ orderId, status, canSwipeNow, collectionStart,
  collectionEnd, lateUntil, collectedAt, redemptionMethod: CONSUMER_SWIPE|RETAILER_CODE|null, receiptAckState:
  NOT_REQUIRED|PENDING|ACKNOWLEDGED }`. `canSwipeNow`: awaiting collection, not fully refunded, the caller holds an
  active authorisation, and now is within window start → `lateUntil` or window end.
- **`POST /internal/savers/orders/:publicId/redeem`** (consumer swipe, R-COL-01/05) + `Idempotency-Key` (uuid,
  required) → 200 `{ status: "COLLECTED", collectedAt }`. Exactly one of any concurrent swipes and staff handovers
  wins; a retry of the winning swipe with the same key returns the same 200. Everyone else gets the order's actual
  state: 409 `SAVERS_ALREADY_COLLECTED { collectedAt, method }`, 409 `SAVERS_NO_SHOW_FINAL`, 409
  `SAVERS_ORDER_CANCELLED`, 409 `SAVERS_ORDER_REFUNDED`, 409 `SAVERS_NOT_IN_WINDOW { collectionStart, collectionEnd,
  lateUntil }`; 403 `SAVERS_NOT_AUTHORISED_COLLECTOR` (the caller's authorisation was revoked).
- **`POST /internal/savers/orders/:publicId/acknowledge-receipt`** + `Idempotency-Key` (uuid, required) → 200
  `{ receiptAckState: "ACKNOWLEDGED" }`; only the food recipient (the accepted gift recipient, else the purchaser);
  idempotent. Others related to the order → 403 `SAVERS_NOT_AUTHORISED_COLLECTOR`; nothing to acknowledge (not a
  staff handover) → 409 `SAVERS_RECEIPT_ACK_NOT_REQUIRED { status, redemptionMethod }`.

**C.5 Consumer cancel (S9, C12.1; R-ORD-20/21).** HMAC + `X-Saveful-Consumer`. Only the purchaser; anyone else → 404.
- **`GET /internal/savers/orders/:publicId/cancel-preview`** → 200 `{ orderId, canCancel, cancelCutoffAt, refundMinor,
  currency, siteTimezone, blockedReason: TOO_LATE|NOT_CANCELLABLE|null }`. `cancelCutoffAt` = `collectionStart −`
  the market's cancellation cut-off (show it in `siteTimezone`). `canCancel`: awaiting collection, not fully refunded,
  and now ≤ `cancelCutoffAt` (the cut-off instant itself is allowed). `refundMinor`: what a cancel now refunds (all that
  is not yet refunded; Saveful absorbs the fee), 0 when it cannot be cancelled. `blockedReason` TOO_LATE: past the
  cut-off; NOT_CANCELLABLE: any other status (collected, no-show, cancelled, fully refunded).
- **`POST /internal/savers/orders/:publicId/cancel`** `{ reason? (≤ 500 chars) }` + `Idempotency-Key` (uuid, required)
  → 200 `{ orderId, status: "CANCELLED_BY_CONSUMER", refundMinor, currency }`; a repeat (any key) returns the same 200.
  Past the cut-off → 409 `SAVERS_CANCEL_TOO_LATE { cancelCutoffAt }`; other states → the C.4 state errors (409
  `SAVERS_ALREADY_COLLECTED`, `SAVERS_NO_SHOW_FINAL`, `SAVERS_ORDER_CANCELLED`, `SAVERS_ORDER_REFUNDED`). The refund is
  sent after the cancel commits; `savers.order.refunded` follows when the provider confirms it (usually at once,
  otherwise by webhook). Units go back on sale while the listing still sells and its window has not ended.

**C.6 Invites: nominees and gifts (S10a; R-GFT-01..08).** HMAC + `X-Saveful-Consumer` (required on every route).
A link is `https://admin.saveful.app/savers/gift/{token}` (GIFT) or `…/savers/collect/{token}` (NOMINEE); the token is 32
random bytes, base64url (43 chars), stored only hashed. An order has at most one open invite.
- **`POST /internal/savers/orders/:publicId/invites`** `{ kind, recipientName? (GIFT: required, 1–80), message? (≤ 150) }`
  → 201 `{ inviteId, kind, url, expiresAt }`. Purchaser only (others 404). No Idempotency-Key (a retry makes a new link and
  revokes the previous one). Revokes any previous invite and the access it gave, then switches the order (R-GFT-08):
  `fulfilmentType` = `GIFT` or `NOMINATED_COLLECTOR`; `giftState` = `UNCLAIMED` for a gift, `REASSIGNED` when a gift
  becomes a nominee. Allowed while the order awaits collection, is not fully refunded and its collection deadline
  (window end or approved late time) has not passed; otherwise the C.4 state errors (409 `SAVERS_ALREADY_COLLECTED`,
  `SAVERS_NO_SHOW_FINAL`, `SAVERS_ORDER_CANCELLED`, `SAVERS_ORDER_REFUNDED`, `SAVERS_NOT_IN_WINDOW` after the deadline).
  `expiresAt` = collection end + the order's no-show grace.
- **`POST /internal/savers/invites/:inviteId/revoke`** → 200 `{ inviteId, status }`. Purchaser only (others 404). Ends an
  open invite, or the order's latest declined one ("Collect it myself"): `status` `REVOKED`, the holder loses access, the
  purchaser can collect again, `fulfilmentType` = `SELF_COLLECT` (a gift's `giftState` = `CANCELLED`). An invite already
  ended returns its current status. Order no longer collectable → the C.4 state errors.
- **`GET /internal/savers/invites/resolve?token=`** (C09) → 200 `{ inviteId, kind, status, senderName, recipientName,
  message, orderReference, collectionStart, collectionEnd, siteTimezone, expiresAt, site { name, businessName, address,
  lat, lng, collectionInstructions }, lines [{ name, quantity, kind, foodType, categoryKey, allergens,
  mayContainAllergens, dietary, foodDateType, foodDate }] }`. **No price or money field, for either kind** (R-GFT-03:
  "Already paid for" is app copy). `senderName` = the purchaser's first name (null if unknown); `status` is `READY`, or
  `ACCEPTED` when the caller already accepted it (then it works even after collection).
- **`POST /internal/savers/invites/accept`** `{ token }` → 200 `{ orderId, role: "NOMINEE"|"GIFT_RECIPIENT" }`; the same
  consumer again → the same 200. The caller gets a collection authorisation. Gift: only the recipient may collect from
  now on (the purchaser cannot swipe), the recipient is the food recipient (R-GFT-07), `giftState` = `ACCEPTED`, event
  `savers.gift.updated`. Nominee: purchaser and nominee may both collect. The order detail/status routes then work for
  the caller with `orderId`.
- **`POST /internal/savers/invites/decline`** `{ token }` → 200 `{ inviteId, status: "DECLINED" }` (a repeat → the same
  200). Before acceptance only. Gift: `giftState` = `DECLINED`, event `savers.gift.updated`; the purchaser can resend (new
  invite) or collect it themself (revoke). Nominee: nothing else changes.
- Errors for resolve / accept / decline: 404 `SAVERS_INVITE_INVALID` (unknown, revoked or declined link; the purchaser's
  own link; the order cancelled, collected, no-show or fully refunded), 410 `SAVERS_INVITE_EXPIRED` (past `expiresAt`),
  409 `SAVERS_INVITE_ALREADY_CLAIMED` (someone else accepted it; also decline after the caller accepted). The app shows
  "This gift is no longer available." for all three (R-GFT-04).
- `giftState` on an order: `UNCLAIMED` (paid gift, or new gift invite) → `ACCEPTED` → `COLLECTED`; or `DECLINED`,
  `EXPIRED` (unclaimed at `expiresAt`), `CANCELLED` (purchaser revoked the gift), `REASSIGNED` (switched to a nominee).
  Reminder `savers.gift.reminder_due` once per gift order still unclaimed 60 min before the window (R-GFT-06).

**C.1 Discovery details (S6).** Every `/internal/savers/*` route: HMAC headers (ARCHITECTURE §4), `@InternalClient('SV1')`,
404 while `SAVERS_ENABLED` is off; any auth failure is 401 `INTERNAL_AUTH_INVALID`. Never cached by svforb.
- **Buyable now** (the only offers ever returned, R-DSC-04): status `LIVE`, `availableFrom` passed, `collectionEnd` not
  passed, `remaining > 0`, site active, site's market `LIVE`. "Today"/"tomorrow" are each **site's local day**.
- **Card** (discover rows, shop offers; R-DSC-02): `{ id (listing publicId), siteRef, siteName, businessName,
  businessType (organisation venue type, e.g. BAKERY, or null), kind, name, imageUrl, categoryKey, foodType,
  referencePriceMinor (BAG: minimum value; ITEM: normal price), saverPriceMinor, savingMinor, savingPct, currency,
  remaining, collectionStart, collectionEnd, siteTimezone, lat, lng, distanceMeters (integer; null without lat/lng) }`.
- **Discover query**: `lat`, `lng` required; `radiusKm` 1–25 (default 5); lists are comma-separated.
  `kind` BAG|ITEM · `categories` categoryKey list · `foodType` · `businessTypes` venue-type list · `collection` NOW
  (window open now) | TODAY | TOMORROW (window starts that local day) | ANY (default) · `maxPriceMinor` (saver price ≤) ·
  `minSavingPct` (≥) · `useBy` ANY (default) | TODAY (use-by date is today) | TOMORROW ("Tomorrow+": no use-by today;
  best-before and undated offers included) · `dietary` (every tag on the listing) · `siteRefs` (favourites only, ≤ 100) ·
  `q` (≥ 2 chars) · `sort` NEAREST (default) | ENDING_SOON | BIGGEST_SAVING (largest `savingMinor`) | LOWEST_PRICE ·
  `page`, `pageSize` (≤ 100). Response `{ rows: [Card], pagination }`. Bad values → 400 (validation).
- **`GET /internal/savers/listings/:publicId?lat&lng`** → Card + `{ description, allergens, mayContainAllergens, dietary,
  typicalContents, storage, instructions, foodDateType, foodDate, foodDateTime, maxPerCustomer, site: { siteRef, name,
  businessName, businessType, address, postcode, lat, lng, siteTimezone, collectionInstructions } }`. Not buyable now
  (or unknown) → 404 `SAVERS_LISTING_NOT_AVAILABLE` ("This offer is no longer available").
- **`GET /internal/savers/sites/:siteRef?lat&lng&page&pageSize`** → `{ siteRef, name, businessName, businessType, address,
  postcode, lat, lng, siteTimezone, distanceMeters, offers: { rows: [Card], pagination } }` (offers ending soonest first).
  Unknown shop, not selling on Savers, or market not live → 404.
- **`POST /internal/savers/sites/batch`** `{ siteRefs (1–100), lat?, lng? }` → `{ rows: [{ siteRef, name, businessName,
  businessType, distanceMeters, liveOfferCount }] }`: one row per known shop in request order; unknown refs left out.

Order detail (consumer) includes: `reference, status, consumerStatusLabel, fulfilmentType, role: "PURCHASER"|
"NOMINEE"|"GIFT_RECIPIENT", site {name, address, lat, lng, siteTimezone}, lines, totalMinor (omitted for
GIFT_RECIPIENT), savingMinor (purchaser only), collectionStart/End, canSwipeNow, canCancel, cancelCutoffAt,
code (6 digits; only if role holds an ACTIVE authorisation and status AWAITING_COLLECTION), gift {state,
recipientName, message}, refund {state, refundedMinor}, issue {state}, receiptAckState, rating, receiptUrl`. Exact shape,
list rows and labels: C.7 below.

**C.7 My Orders and order detail (S10b; SPEC §8.1, C12).** HMAC + `X-Saveful-Consumer` (required).
- **Who sees an order:** its purchaser, and a consumer holding a nominee or gift-recipient authorisation that was not
  revoked. Unpaid orders (`PENDING_PAYMENT`, `PAYMENT_FAILED`) are never shown (detail → 404). `role` = `PURCHASER`,
  else `GIFT_RECIPIENT`, else `NOMINEE`.
- **`GET /internal/savers/orders?scope=ACTIVE|PAST|GIFTS&page&pageSize`** (`scope` required; `pageSize` ≤ 100, default
  25) → `{ rows: [Row], pagination }`. ACTIVE = awaiting collection and not fully refunded, soonest window first; PAST =
  everything else, latest window first; GIFTS = orders the caller bought that are or were gifts, plus gifts they
  received, newest first. **Row:** `{ orderId, reference, status, consumerStatusLabel, role, fulfilmentType, siteName,
  siteTimezone, collectionStart, collectionEnd, lines [{ name, quantity }], totalMinor, currency, gift { state,
  recipientName } | null, receiptAckState }`; `totalMinor` and `currency` are absent for a `GIFT_RECIPIENT`.
- **`GET /internal/savers/orders/:publicId`** → `{ orderId, reference, status, consumerStatusLabel, fulfilmentType, role,
  site { name, address, lat, lng, siteTimezone }, lines [{ lineId, name, quantity, kind, foodType, categoryKey,
  unitPriceMinor, rating }], totalMinor, currency, savingMinor, collectionStart, collectionEnd, canSwipeNow, canCancel,
  cancelCutoffAt, code, gift { state, recipientName, message } | null, refund { state, refundedMinor } | null,
  issue { state }, receiptAckState, rating { allowed }, receiptUrl }`.
  - Gift recipient: **no money at all** (R-GFT-03): `totalMinor`, `currency`, `savingMinor` and each line's
    `unitPriceMinor` are absent and `refund` is null. `savingMinor` is the purchaser's only (absent for others).
  - `canCancel` / `cancelCutoffAt`: the purchaser's (C.5 rules); false / null for others. `canSwipeNow` as C.4.
  - `code` (6 digits): only while the caller holds an ACTIVE authorisation and the order awaits collection (not fully
    refunded); else null (a gift's purchaser has none once the gift is accepted).
  - `gift`: when the order is or was a gift (null for a nominee); `recipientName` / `message` of the latest gift invite.
  - `lines[].rating`: the caller's score (1–5) or null. `rating.allowed`: the order is COLLECTED and the caller is its
    food recipient (C.8).
  - `receiptUrl`: always null for now (no hosted receipt); the app builds the receipt from these fields.
- **`consumerStatusLabel`** (one per order, derived in this order, SPEC §8.1): `ISSUE_REPORTED` (issue OPEN) →
  `REFUNDED` / `PARTIALLY_REFUNDED` (refund state; a cancelled order whose refund has started shows `REFUNDED`) →
  `CANCELLED` → `NO_SHOW` → `COLLECTED` → for the **purchaser** of a gift only: `GIFT_AWAITING_ACCEPTANCE` (unclaimed or
  not sent), `GIFT_DECLINED`, `GIFT_EXPIRED`, `GIFT_ACCEPTED` → `READY_TO_COLLECT` (from window start until collected or
  no-show, grace included) → `COLLECTION_NOT_OPEN`. Recipients and nominees never get the gift labels.

**C.8 Rating (S10b; R-PST-02).** **`PUT /internal/savers/order-lines/:lineId/rating`** `{ score }` (integer 1–5) → 200
`{ lineId, score }`; again → the score is replaced (one per line per consumer). Only the food recipient (the accepted
gift recipient, else the purchaser) of a COLLECTED order (refunds afterwards do not matter). Others related to the
order (nominees, a gift's purchaser) or not yet collected → 403 `SAVERS_RATING_NOT_ALLOWED`; unknown line or no relation
→ 404; bad score → 400. Ratings are internal (aggregates only).

**C.9 Account deletion (S10b; R-SEC-02).** **`POST /internal/savers/consumers/anonymise`** (the consumer is
`X-Saveful-Consumer`; no body) → 200 `{ anonymisedAt, cancelledOrders }`; a repeat returns the same. sv1 calls it before
deleting the user and retries on failure (steps are safe to repeat; `anonymisedAt` is set last).
- Kept: orders, payments, flags and the pseudonymous `consumerRef` (tax retention). Cleared: `displayName` (later calls
  never restore it), saved cards (detached at the provider), names and messages on invites they sent, their cancel
  reasons.
- Support issues (decided 2026-12-14, additive): each issue keeps `reason`, `status`, refunds and the business's
  reply; the customer's `details` become `"[Removed: the customer deleted their account]"` and its photos are
  deleted (B24 then shows that text and `photoUrls: []`).
- Links on their orders that nobody has accepted are revoked; an accepted gift or nominee keeps its access, so an order
  past its cut-off can still be collected. Nominee / gift-recipient access they hold on others' orders is revoked (an
  accepted gift goes back to its purchaser: self-collect, `giftState` CANCELLED; no event).
- Upcoming orders still before their cancel cut-off are cancelled with a full refund (C.5; `savers.order.cancelled`
  `by: CONSUMER`, `reason: null`, then `savers.order.refunded`); `cancelledOrders` counts them. Orders past the cut-off
  stay and are collected or become no-shows as normal. sv1 must accept these events for a user it has deleted.

---

## D. svforb internal analytics API for saveful-india-web  (`/internal/analytics/savers/*`, HMAC key `INDIA_WEB`)

Query: `?from=YYYY-MM-DD&to=YYYY-MM-DD&markets=AU,NZ&businessTypes=&categories=&granularity=day|week|month`.
- `GET …/kpis` → `{ perCurrency: [{ currency, marketplaceSalesMinor, salesChangePct, savefulNetRevenueMinor,
  donatedMinor }], completedOrders, activeBusinesses, registeredBusinesses, purchasingUsers, repeatPurchasingPct }`
  (money only inside `perCurrency`; counts are global)
- `GET …/sales-series` → `[{ bucket, salesMinor, orders }]`
- `GET …/order-outcomes` → `{ collected, noShow, cancelled, refunded, giftPct, nomineePct }` (counts + pct)
- `GET …/by-market` → `[{ market, currency, businesses, salesMinor, orders, commissionBps, donatedMinor,
  refundRatePct, noShowRatePct, status }]`
- `GET …/businesses` → `{ registered, activated, activeListingBusinesses, activeListingSites,
  listingsPerActiveSitePerWeek, unitsListed, sellThroughPct, retainedPct (active this period and previous),
  businessesAlsoDonating, trialledMfc }` (brief §25)
- `GET …/purchasers` → `[{ consumerRef, orders, firstOrderAt }]` paginated (sv1/india-web joins to Mongo users for
  "new app sign-ups from Savers", My Kitchen and Make engagement — PII stays in Mongo)
- `GET …/export.csv?section=` (all of the above)
Multi-currency: totals are returned **per currency**; never summed across currencies.
- **S13 details (additive).** Auth: HMAC with a key whose client is `INDIA_WEB` (an `SV1` key, a bad signature, a
  stale timestamp or a replayed nonce → 401 `INTERNAL_AUTH_INVALID`). Same numbers as B17–B23 for the same orders
  (same query layer; sales = gross − refunds by collection date, R-RPT-05). Period: `from`/`to` are local dates in
  `Australia/Melbourne`, or in the market's timezone when exactly one market is given; default this month to today;
  at most 366 days (400). Unknown market → 400. Markets with status `NOT_SET_UP` are left out unless named.
  `sales-series` rows carry an additive `currency` (one row per bucket **per currency**; empty buckets are
  returned as 0; `bucket` = `YYYY-MM-DD`, week = its Monday, month = `YYYY-MM`). `salesChangePct` compares with the
  previous period of the same length; `null` when that period had no sales. Percentages in §D have 1 decimal.
  `purchasers` → `{ rows: [{ consumerRef, orders, firstOrderAt }], pagination: { page, pageSize, total, totalPages } }`,
  `pageSize` default 100, at most 500 (400 above). `export.csv?section=kpis|sales-series|order-outcomes|by-market|
  businesses|purchasers` (+ the same filters): UTF-8 BOM, a first `# Saveful Savers export · …` filter line,
  `Content-Disposition: attachment`. `businesses.activated` counts organisations with an ACTIVE activation whose
  `activatedAt` is before the end of the period. Fixtures: `contracts/fixtures/analytics/*.json`.

---

## E. svforb admin API  (`/admin/savers/*`, PLATFORM_ADMIN; Saveful-enterPrise admin)
- `GET /admin/savers/overview` (marketplace KPIs) · `GET /admin/savers/businesses?status=` ·
  `POST /admin/savers/businesses/:orgId/suspend|unsuspend` `{ reason }`
- `GET /admin/savers/listings?q=&status=` · `POST /admin/savers/listings/:id/remove` `{ reason }`
- `GET /admin/savers/orders?q=<reference>` · `GET /admin/savers/orders/:id` (timeline from OrderEvent +
  `outbox: [{ id, type, status: PENDING|FAILED|DELIVERED|DEAD, attempts, lastError }]`; `id` = eventId, FAILED = being retried) ·
  `POST /admin/savers/orders/:id/cancel` `{ reason }` · `POST /admin/savers/orders/:id/refund` `{ amountMinor, businessCaused, reason }`
- `GET /admin/savers/issues?status=` · `POST /admin/savers/issues/:id/propose` `{ refundMinor }` ·
  `POST /admin/savers/issues/:id/resolve` `{ resolution, refundMinor?, businessCaused }`
- `GET /admin/savers/flags` · `POST /admin/savers/flags/:id/review` `{ note }`
- `GET /admin/savers/markets` · `GET /admin/savers/markets/:code` · `POST /admin/savers/markets/:code/settings`
  `{ …settings, effectiveFrom, reason }` (D05; reason required; audit) · `GET /admin/savers/markets/:code/history`
- `POST /admin/savers/markets` `{ code, name, currency, taxName, taxRateBps, timezone, reason }` (SG1, D05 "Add market") → 201 as
  `GET …/:code`, status `DRAFT`; it exists already or the time zone is unknown → 400. The first `…/settings` needs every setting.
- `PUT /admin/sites/:siteId/billing-code` `{ billingCode (≤40, null clears), reason }` · `POST /admin/organisations/:orgId/billing/modules-switch` `{ reason }` · `GET /admin/billing/past-due` → `rows[{orgId, orgName, amountMinor, currency, since, attempts}]` (S16)
  - **S16 details (additive).** Platform admins only; 404 while `SAVERS_ENABLED=false`. `reason` 3–500 characters
    (else 400 `SAVERS_REASON_REQUIRED`). Billing code: trimmed, ≤ 40 printable characters, `""`/`null` clears; audited
    (area MODULES, `site.billing_code_set`); the site's invoice line name follows (no charge); response
    `{ siteId, organisationId, billingCode }`; 404 unknown site. Business users have no write route for it (the shared
    site create/update DTOs do not accept it). Admin modules-switch takes an optional `confirm` (default **true**;
    `false` previews) and returns the B.8 switch body; audit `billing.modules_opt_in` with `via: "ADMIN"` and the reason.
    Past-due rows also carry `billingModel`, `plan`, `stripeInvoiceId`; `since` = first failure on that invoice (ISO);
    `attempts` = Stripe's attempt count; `pagination { page, pageSize (default 25, ≤ 100), total, totalPages }`.
- `GET/PUT /admin/organisations/:orgId/modules` (D06 switches) · `GET/POST /admin/organisations/:orgId/prices`
  `{ items: [{ priceKey: MFC|CONNECT|MFC_CONNECT|SELL_MORE, siteId?, amountMinor }], saversCommissionBpsOverride?,
  sellMoreAgreement?: { monthlyFeeMinor, creditAgainstCommission, commissionBps, onboardingFeeMinor },
  effectiveFrom (1st of a future month), reason }` (append-only; GET returns current + scheduled) ·
  `GET /admin/organisations/:orgId/monthly-fee-preview`
  - `PUT …/modules` body = B.8 PUT + `reason` (required); both return the B.8 shape.
  - `GET|POST …/prices` → `{ scope, saversCommission (SG1, as B.8, now), timezone, defaults: { …priceKey: minor }, current: { items: [{ priceKey, siteId|null,
    amountMinor, currency, effectiveFrom, reason }], saversCommissionBps: { rateBps, effectiveFrom, reason }|null,
    sellMoreAgreement: { …terms, effectiveFrom, reason }|null }, scheduled: { items[], saversCommissionBps[],
    sellMoreAgreements[] } }`. POST errors: 400 `SAVERS_INVALID_PRICE` (effectiveFrom not the 1st of a future month,
    nothing to change, per-site SELL_MORE, duplicate item), 400 `SAVERS_REASON_REQUIRED`, 404 `SAVERS_FORBIDDEN_SITE`.
  - `monthly-fee-preview?asOf=` → `{ scope, currency, timezone, asOf, monthlyFeeFrom, current: Lines, next: Lines,
    changeMinor }`, `Lines = { pricesAsOf, sites[] (as B.8), sellMore, feeLines[], sitesTotalMinor (SG1, as B.8), totalMinor, complete }`; same switches,
    `current` priced at `asOf`, `next` at `monthlyFeeFrom`.
- **PB2 details (additive).** Platform admins only (403 otherwise; 404 while `SAVERS_ENABLED=false`). Every write needs
  `reason` 3–500 characters (flags: `note`), else 400 `SAVERS_REASON_REQUIRED`; it writes one `audit_logs` row (area
  `SAVERS`, `newValue.reason`) in the same transaction as the change, so a failed write leaves none. Market settings and
  flag reviews have no organisation: their own rows keep who/when/why (`MarketSettingVersion.changedByUserId` +
  `reason`; `ConsumerFlag.reviewedByUserId` + `note`). Lists take `page`, `pageSize` (≤ 100) and return `pagination`.
  - `overview?from&to&market=` → `{ period, timezone, currencies: [{ currency, salesMinor, soldUnits, listedUnits,
    sellThroughPct, uniqueBuyers, orders, grossMinor, refundsMinor, feesMinor, commissionMinor, businessNetMinor,
    donatedBySavefulMinor, savefulNetMinor }], activity: { businesses, sites, listings, unitsListed }, food: {
    soldToCustomersKg, donatedKg, mfcRecordedKg }, attention: { issuesForSaveful, openFlags, failedPayouts,
    deadOutboxEvents, suspendedBusinesses } }` (same definitions as B.7; default every LIVE market, Melbourne dates).
  - `businesses?status=&q=` rows `{ orgId, name, status (SUSPENDED when suspended by Saveful), activatedAt,
    suspendedAt, suspendedReason, sites, liveListings }`; suspend/unsuspend return the row + `listingsChanged`. Suspend
    pauses LIVE/SCHEDULED/SOLD_OUT/PAUSED listings with `ADMIN_SUSPENDED` (the business cannot resume them; publish →
    403 `SAVERS_NOT_ACTIVATED`); unsuspend resumes the `ADMIN_SUSPENDED` ones that are still valid. Repeating either is
    a no-op (200, not audited). Unknown/not started → 404.
  - `listings?q=&status=&orgId=` rows `{ id, name, kind, status, pausedReason, organisationId, organisationName, siteId,
    siteName, collectionStart, collectionEnd, quantityTotal, quantitySold, remaining, saverPriceMinor, currency,
    createdAt }`; `remove` `{ reason, businessCaused? }` → `{ listing, cancelledOrders }` (409 when already ended).
  - `markets` → `rows[{ code, name, currency, timezone, status, currentVersionId, currentEffectiveFrom,
    scheduledChanges }]`; `markets/:code` → `{ …market, current, scheduled[], preview }`; POST settings →
    201 `{ version, status, preview }`. `effectiveFrom` = local date (YYYY-MM-DD) ≥ tomorrow in the market timezone
    (midnight local); one version per instant; omitted settings keep the value in effect then; `status` applies at once.
    400: past/today date, bps outside 0–10000, minutes/hours ≤ 0, donation on without recipient, nothing changed.
    `preview` = `{ grossMinor: 1000, estimatedFeeMinor, businessMinor, savefulMinor, donationMinor }` with the example
    fee (AU launch: 48 / 762 / 190 / 19). `history` → `{ code, rows[{ versionId, effectiveFrom, changedAt, changedBy:
    {userId, name}|null, reason, changes: { <setting>: { from, to } } }] }` newest first.
  - `orders?q=` (SV-XXXXXX, #XXXX, or order id; anything else → no rows) rows `{ orderId, reference, shortRef, status,
    organisationId, organisationName, siteId, siteName, currency, grossMinor, refundedMinor, refundState, payoutState,
    issueState, fulfilmentType, collectionStart, collectionEnd, createdAt }`; detail adds `cancelledAt, collectedAt,
    noShowAt, lines[], refunds[{id, amountMinor, status, reason, businessCaused, createdAt}], timeline[{type, actorType,
    at, data}]` (personal keys removed) and `outbox[]`. `cancel` `{ reason, businessCaused? }` (409 unless awaiting
    collection); `refund` `{ amountMinor, businessCaused, reason }` + optional `Idempotency-Key` (uuid) → the detail;
    over what is left → 400 `SAVERS_REFUND_EXCEEDS_REMAINING`. No consumer id/ref/contact anywhere.
  - `issues?status=` rows `{ id, orderId, orderReference, organisationId, organisationName, siteId, siteName, reason,
    details, photoUrls, status, currency, refundableMinor, proposedRefundMinor, proposedAt, businessReply,
    businessRepliedAt, businessAcceptedAt, resolution, refundMinor, businessCaused, resolvedAt, reportedAt }`;
    `propose` `{ refundMinor, reason }` → AWAITING_BUSINESS; `resolve` `{ resolution: REFUND|NO_REFUND, refundMinor?
    (REFUND), businessCaused, reason }` → RESOLVED (+ refund `ISSUE_RESOLUTION`). Both emit `savers.issue.updated`;
    409 once resolved.
  - `flags?status=OPEN|REVIEWED` rows `{ id, consumerRef (null once anonymised), reason, count, status, note,
    reviewedAt, createdAt }`; `review` `{ note }` → the row (409 when already reviewed).
- `POST /admin/savers/recalls` (Saveful-initiated recall) `{ organisationId, batchNumber, productId?, reason, instructions }`
  → the B.6 recall response; every site of the organisation (S11c). Unknown organisation → 404.
- `POST /admin/savers/outbox/:id/replay` `{ reason }` (re-send a DEAD outbox event to sv1; `:id` = eventId) → 200 the outbox
  item `{ id, type, status: PENDING, attempts: 0, lastError: null }`; 400 `SAVERS_REASON_REQUIRED`; 404 unknown; 409 not DEAD

---

## F. Events  (svforb outbox → sv1 `POST /api/internal/savers/events`)

Envelope: `{ "eventId": "uuid", "type": "…", "occurredAt": "…", "version": 1, "data": { … } }`; batch body
`{ "events": [ … ] }`. sv1 responds 200 with `{ "accepted": ["eventId", …] }`; anything not accepted is retried.

| Type | `data` | sv1 action |
|---|---|---|
| `savers.order.paid` | orderId, reference, purchaserRef, fulfilmentType, siteName, lines[{lineId, name, quantity, kind, foodType, categoryKey, referencePriceMinor, unitPriceMinor, netWeightKg, productId, foodDateType, foodDate}], totalMinor, savingMinor, currency, collectionStart, collectionEnd, siteTimezone, receipt{businessName, abn, gstMinor, gstRegistered} | Push "Order confirmed", receipt email, expected savings, schedule "collection opening soon" |
| `savers.order.collected` | orderId, purchaserRef, foodRecipientRef, collectorRef (null for a staff handover), method: CONSUMER_SWIPE\|RETAILER_CODE, collectedAt, currency, totalMinor, savingMinor, lines[same fields as `paid`], receiptAckRequired (true only for RETAILER_CODE) | Savings record; My Kitchen auto-add (if not receiptAckRequired); C11 state; notify purchaser if gift |
| `savers.order.receipt_acknowledged` | orderId, foodRecipientRef | My Kitchen auto-add (after fallback) |
| `savers.order.no_show` | orderId, purchaserRef | Push "No-show" |
| `savers.order.cancelled` | orderId, purchaserRef, by: CONSUMER\|BUSINESS\|ADMIN, reason (null when none given), refundMinor | Push (store closed and refunded / cancelled) |
| `savers.order.refunded` | orderId, purchaserRef, refundMinor, totalRefundedMinor, partial (sent when the provider confirms the refund; a failed refund sends nothing) | Push "Refund processed"; adjust savings |
| `savers.issue.updated` | issueId, orderId, purchaserRef, status, resolution?, refundMinor? | Push "Problem report outcome" when `status` is `RESOLVED`; other statuses (sent on every change after the report, S11c) need no push |
| `savers.gift.updated` | orderId, purchaserRef, recipientRef?, state | Push to purchaser (accepted/declined/expired). Sent for `ACCEPTED` and `DECLINED` (with `recipientRef`, the consumer who acted) and `EXPIRED` (no `recipientRef`; not for a cancelled order). Collection is told by `savers.order.collected` (no `COLLECTED` gift event; S10a) |
| `savers.gift.reminder_due` | orderId, purchaserRef | Push unclaimed reminder |
| `savers.listing.published` | listingId (listing public id), siteRef (`"site_" + id`, §A), orgId, lat, lng, categoryKey, foodType, kind, saverPriceMinor, referencePriceMinor, collectionStart, collectionEnd, siteTimezone, isRelist, isNewRetailer | Discovery notification matcher |
| `savers.listing.restocked` | same fields as `savers.listing.published` (emitted when remaining goes 0 → >0 on a LIVE listing) | "Back in stock" matcher |
| `savers.recall.issued` | recallId, orderIds[], purchaserRefs[], productName, reason, instructions, businessName | Push + email recall alert. `purchaserRefs` = purchasers and gift recipients, once each (S11c); sent only when some order is affected |

Ordering is not guaranteed; handlers must be idempotent and tolerate out-of-order (check current state via
internal API when needed).

---

## G. sv1 consumer API  (`/api/savers/*`, sv1 JWT; saveful-app)

Proxies to §C (adds `isFavourite`, ingredient matches, saved locations) plus sv1-owned endpoints:

| Method & path | Notes |
|---|---|
| `GET /savers/home?lat&lng` | C01: `{ offers: Card[] (≤3 nearest within 25 km, +isFavourite), saviRecommendation: null \| { key: "SAVERS_HOME_NONE_NEARBY", ctaKey: "SAVERS_EXPLORE" } }` (copy keys; the app owns the text). Fixture `sv1/home.json` |
| `GET /savers/discover?…` | → §C discover (+`isFavourite`); extra sv1 param `favouritesOnly=true` (sv1 sends the user's 100 most recent favourite siteRefs; none → empty page, no svforb call). lat/lng rounded to 3 dp, cached 30 s per query (not per user). Optional analytics param `source=TAB\|HOME\|NOTIFICATION\|LINK\|FAVOURITE` (V7 funnel; not sent to svforb). Fixture `sv1/discover.json` |
| `GET /savers/offers/:id?lat&lng` | → §C listing + `isFavourite` + `mealIdeas[]` (≤3 `{ recipeId, title, heroImageUrl }`, only for `foodType` INGREDIENT, user's country; else `[]`) (C06B). Optional analytics param `source` as for discover. Fixture `sv1/offer.json` |
| `POST /savers/checkout` | → §C checkout. `Idempotency-Key` (uuid) required (missing → 400 `SAVERS_IDEMPOTENCY_KEY_REQUIRED`) and forwarded unchanged. Needs `User.name` (403 `SAVERS_ACCOUNT_INCOMPLETE { missing: ["name"] }`); sv1 sends the first word as `X-Saveful-Consumer-Name`. 10/min/user (429 `SAVERS_RATE_LIMITED`). Fixture `sv1/checkout.json` |
| `POST /savers/orders/:id/payment-status` | → §C (no body, no key; safe to repeat). Fixture `sv1/payment-status.json` |
| `GET /savers/orders?scope=` · `GET /savers/orders/:id` · `GET /savers/orders/:id/status` | → §C (C.7, C.4). sv1 removes money from anything a `GIFT_RECIPIENT` sees and `savingMinor` for non-purchasers again, whatever svforb sends. `/status` is cached 2 s per order and user; events and the user's own cancel / acknowledge clear it. Fixtures `sv1/orders-*.json`, `sv1/order-status.json` |
| `POST /savers/orders/:id/collect` | → §C redeem. `Idempotency-Key` required and forwarded; 20/min/user. 200 `{ status: "COLLECTED", collectedAt }`; svforb errors pass through. Fixture `sv1/collect.json` |
| `POST /savers/orders/:id/acknowledge-receipt` · `GET /savers/orders/:id/cancel-preview` · `POST /savers/orders/:id/cancel` | → §C (C.4, C.5). Both POSTs: `Idempotency-Key` required and forwarded; rate-limited. Fixtures `sv1/cancel*.json`, `sv1/acknowledge-receipt.json` |
| `POST /savers/orders/:id/invites` · `POST /savers/invites/:id/revoke` · `GET /savers/invites/resolve?token=` · `POST /savers/invites/accept` · `POST /savers/invites/decline` | → §C.6. Create adds `shareText` (sv1-built share-sheet text around `url`). `resolve` is rebuilt field by field: never any money; accept → `{ orderId, role }` only. No Idempotency-Key; sent once. 10/min (create, revoke), 30/min (resolve/accept/decline). The token is never logged. Fixtures `sv1/invites-*.json` |
| `POST /savers/orders/:id/issues` · `POST /savers/uploads/presign` · `PUT /savers/order-lines/:lineId/rating` | → §C (issues / presign rows, C.8). sv1 validates first (reason enum, details 1–1000, ≤ 3 unique photo ids; JPEG/PNG/WebP/HEIC/HEIF; score 1–5). 10/min, 10/min, 30/min. Fixtures `sv1/issues-create.json`, `sv1/uploads-presign.json`, `sv1/rating.json` |
| `GET/DELETE /savers/payment-methods` | → §C.3. GET → `{ rows: [{ id, brand, last4, expMonth, expYear }], pagination }` (one page); DELETE `/:id` → 204 (10/min). Fixture `sv1/payment-methods.json` |
| `POST /savers/events` `{ type: SAVERS_TAB_OPENED\|NOTIFICATION_OPENED, notificationType? (push `data.type`, `[a-z0-9_]{1,64}`), listingId?, source: TAB\|HOME\|NOTIFICATION\|LINK\|FAVOURITE }` | sv1-owned funnel capture (R-RPT-13): 202 no body (stored in the background; a storage failure never fails the call); unknown field / type → 400; 60/min/user (429 `SAVERS_RATE_LIMITED`). Call on opening the Savers tab and on opening any `savers_*` push. sv1 itself records DISCOVER_VIEWED, LISTING_VIEWED (each at most once per 5 min per user / listing), CHECKOUT_STARTED, ORDER_PAID |
| `GET /savers/orders/:id/post-collection` | sv1-owned (C11/C14): `{ ready, celebrateSavingMinor, currency, kitchenAdded: [{inventoryItemId, name, note}], needsManualAdd, receiptAckPending, recipes: [{recipeId, title, heroImageUrl}] }`. `ready:false` (empty fields) until sv1 has handled `savers.order.collected`: poll 1–2 s, ~10 s max. For the food recipient only; not the user's order → 404. A gift recipient gets `celebrateSavingMinor: 0, currency: null` (never the price; R-GFT-07); the gift's purchaser gets `ready:true` with the saving and `kitchenAdded: []` (V7). Fixture `sv1/post-collection.json` |
| `GET/POST/DELETE /savers/favourites` `{ siteRef }` · `GET /savers/favourites?tab=SHOPS\|OFFERS` | sv1 Mongo (C15). POST → 201 `{ siteRef, createdAt }` (200 when already a favourite); DELETE (body `{ siteRef }`) → 204, idempotent. SHOPS (`lat`/`lng` optional, `page`, `pageSize`): page of `{ siteRef, available, name, businessName, businessType, distanceMeters, liveOfferCount, favouritedAt }`, `available:false` + nulls for sites svforb no longer returns (grey card). OFFERS (`lat`/`lng` required): discover page of the favourite sites' live offers. Fixtures `sv1/favourites-*.json` |
| `GET/PUT /savers/preferences` | `{ notifyFavourites, discovery: { enabled, radiusKm, categories[], times: ["LUNCH","DINNER"], maxPerDay, pausedUntil }, locationConsent, marketingConsent }`. Defaults: notifyFavourites true, discovery off (radius 5 km, both times, maxPerDay 2), consents false. PUT is partial (send only what changed; `discovery` merges field by field); radiusKm 1–25, maxPerDay 1–5. `locationConsent:false` also deletes the stored last-known location. Fixture `sv1/preferences.json` |
| `GET/POST/PATCH/DELETE /savers/locations` | saved places (Home/Work/…, C02.1/C03) `{ label ≤40, address ≤200, lat, lng, isDefault? }` → `{ id, label, address, lat, lng, isDefault, createdAt }`. First place is the default; exactly one default; deleting it promotes the oldest. Max 10 per user (409 `SAVERS_LOCATION_LIMIT`). Fixture `sv1/locations.json` |
| `POST /savers/locations/last-known` `{ lat, lng }` | consented foreground location for nearby notifications → 204; 403 `SAVERS_LOCATION_CONSENT_REQUIRED` unless `locationConsent` is true; 30/min/user |
| `GET /savers/savings?period=WEEK\|MONTH\|YEAR\|ALL` | C13 (default ALL; rolling 7/30/365 days): `{ period, savers: { moneySavedMinor, retailValueMinor, spentMinor, purchases, currency (null when no own purchase), weekly: [12 × { weekStart (Monday, Melbourne, yyyy-mm-dd), moneySavedMinor, purchases }], byKind{bags, items}, recent: [≤5 × { orderId, collectedAt, siteName, gift, moneySavedMinor, retailValueMinor, spentMinor, currency, bags, items, status: ACTIVE\|REDUCED\|REVERSED }] }, cooking: { potentialSavedMinor, meals } }`. Money = the user's own collected orders after refunds (a full refund is not a purchase); a gift counts for the purchaser's money and as food (byKind, `recent` with money null) for the recipient. `cooking` = Track figures (lifetime for ALL; food-saved events in the window otherwise). Fixture `sv1/savings.json` |

Feature flag for the app (existing endpoints, V8): `GET /api/app-config` (`redesign.savers`) and the redesign-rules GET/PUT responses
carry the `savers` rule (`minAppVersion`, allow list, percent) only while sv1 `SAVERS_ENABLED=true`; with the flag off
the key is absent, so the app treats Savers as off. All other keys are unchanged.

## H. sv1 internal
- `POST /api/internal/savers/events` (svforb HMAC; §F). Signed exactly like ARCHITECTURE §4 with `SVFORB_EVENTS_KEY_ID` /
  `SVFORB_EVENTS_HMAC_SECRET`; the signed path is the path of svforb's `SV1_EVENTS_URL` (`/api/internal/savers/events`)
  and the body hash is over the exact bytes sent. Any auth failure (missing header, other key id, timestamp > ±300 s,
  bad signature, nonce reused within 10 min) → 401 `INTERNAL_AUTH_INVALID`. `SAVERS_ENABLED=false` → 404.
  Body `{ events: [envelope] }`, at most 100 (else 400). Reply 200 `{ accepted: [eventId] }`: every event with a usable
  `eventId` is accepted once stored (duplicates and unknown types included: stored, not reprocessed / skipped); an
  envelope without an `eventId`, or one sv1 could not queue, is left out so svforb resends it. Handling is
  asynchronous (BullMQ `savers-events`, 5 attempts); see V3 handoff for what each type does.

## I. Error codes
`SAVERS_NOT_ACTIVATED`, `SAVERS_MODULE_OFF`, `SAVERS_MARKET_NOT_LIVE`, `SAVERS_PAYOUT_NOT_READY`,
`SAVERS_VIEW_ONLY`, `SAVERS_FORBIDDEN_SITE` (as 404), `SAVERS_INVALID_PRICE`, `SAVERS_DISCOUNT_TOO_LOW`,
`SAVERS_INVALID_QUANTITY`, `SAVERS_INVALID_WINDOW`, `SAVERS_WINDOW_AFTER_USE_BY`, `SAVERS_DECLARATION_REQUIRED`,
`SAVERS_QTY_BELOW_COMMITTED`, `SAVERS_VERSION_CONFLICT`, `SAVERS_LISTING_NOT_AVAILABLE`, `SAVERS_INSUFFICIENT_STOCK`,
`SAVERS_PURCHASE_LIMIT`, `SAVERS_PRICE_CHANGED`, `SAVERS_TERMS_REQUIRED`, `SAVERS_INCOMPATIBLE_LINES`,
`SAVERS_DELIVERY_NOT_SUPPORTED`, `SAVERS_PAYMENT_FAILED`, `SAVERS_RESERVATION_EXPIRED`, `SAVERS_IDEMPOTENCY_CONFLICT`,
`SAVERS_NOT_IN_WINDOW`, `SAVERS_ALREADY_COLLECTED`, `SAVERS_ORDER_CANCELLED`, `SAVERS_ORDER_REFUNDED`,
`SAVERS_NO_SHOW_FINAL`, `SAVERS_NOT_AUTHORISED_COLLECTOR`, `SAVERS_CODE_INVALID`, `SAVERS_CODE_WRONG_SITE`,
`SAVERS_CODE_LOCKED` (429), `SAVERS_RECEIPT_ACK_NOT_REQUIRED` (409), `SAVERS_CANCEL_TOO_LATE`, `SAVERS_INVITE_INVALID`, `SAVERS_INVITE_EXPIRED`,
`SAVERS_INVITE_ALREADY_CLAIMED`, `SAVERS_ISSUE_WINDOW_CLOSED`, `SAVERS_RATING_NOT_ALLOWED`,
`SAVERS_REASON_REQUIRED`, `SAVERS_MULTI_SITE_ONLY` (403, D03 sites tab for a single-site org),
`SAVERS_REFUND_EXCEEDS_REMAINING` (400), `SAVERS_MODULE_BILLING_UNAVAILABLE` (409, S16, `details.reason`),
`SAVERS_ALREADY_MODULE_BILLING` (409, S16), `SAVERS_WEIGHT_REQUIRED` (400, SG1, B16 donate: this food has no known weight, send `weightKg`), `SAVERS_REMAINING_NOT_ELIGIBLE` (409, B16: e.g. relist before the window has ended), `SAVERS_ISSUE_NOT_ACTIONABLE` (409, B24: reply or accept-refund in a state that does not allow it; S11c), (`SAVERS_ISSUE_WINDOW_CLOSED` above is 409, like `SAVERS_CANCEL_TOO_LATE`), `SAVERS_ENTERPRISE_ONLY` (400, group/cluster/territory filter on a non-enterprise org), `INTERNAL_AUTH_INVALID`, `SAVERS_UPSTREAM_UNAVAILABLE` (sv1, 503), `SAVERS_ACCOUNT_INCOMPLETE` (sv1, 403), `SAVERS_LOCATION_LIMIT` (sv1, 409: an 11th saved place), `SAVERS_LOCATION_NOT_FOUND` (sv1, 404: a saved place that is not the user's or is gone), `SAVERS_LOCATION_CONSENT_REQUIRED` (sv1, 403: last-known location without `locationConsent`), `SAVERS_IDEMPOTENCY_KEY_REQUIRED` (sv1, 400: a money or state POST without an `Idempotency-Key` uuid), `SAVERS_RATE_LIMITED` (sv1, 429, `details.retryAfterSeconds`).

## J. Socket (svforb `/savers` namespace)
Client connects with `auth: { token: <business JWT> }`, emits `subscribe { siteId }`; server emits
`order.created` (S7), `order.cancelled` (S9), `order.collected` `{ orderId, shortRef, lines, collectedAt, method }`
(S8), `order.no_show` (S8), `listing.updated { listingId, sold, reserved, remaining, status }` (every stock change,
via `ListingsService.onRemainingChanged`).

**J.1 Details (S8c).** socket.io, path `/socket.io`, namespace `/savers`, on the API host (no `/api/v1` prefix).
- **Handshake:** `auth: { token }` (or `Authorization: Bearer` header) with the business JWT of an active user. No
  token, an invalid or expired one, or `SAVERS_ENABLED` off → the server emits `error { message: "Unauthorized" }` and
  disconnects (`io server disconnect`). The socket is also disconnected when the token expires: reconnect with a fresh
  token and subscribe again. Browser origins: `SOCKET_CORS_ORIGINS` (the portal).
- **`subscribe { siteId }`** → ack `{ ok: true }`, or `{ ok: false, code: "SAVERS_FORBIDDEN_SITE" }` for a site outside
  the user's reach (same rule as the HTTP routes) or a bad `siteId`. Subscribe once per site; one socket can watch
  several sites. **`unsubscribe { siteId }`** → ack `{ ok: true }`. Rooms are not restored after a reconnect.
- **Events** (to the site's subscribers, after the change is committed; every payload carries `siteId`; no consumer
  details; clients re-fetch what they show):
  - `order.created { siteId, orderId, shortRef }`: an order was paid.
  - `order.collected { siteId, orderId, shortRef, lines: [{ name, quantity }], collectedAt, method }`.
  - `order.no_show { siteId, orderId, shortRef, lines: [{ name, quantity }] }`.
  - `order.cancelled { siteId, orderId, shortRef, by: CONSUMER|BUSINESS|ADMIN }` (S9): remove it from Collections.
  - `listing.updated { siteId, listingId, sold, reserved, remaining, status }`.
- Delivery is best effort: keep the 15 s poll while Collections is open (ARCHITECTURE §7). Fixture
  `business/socket-events.json`.
