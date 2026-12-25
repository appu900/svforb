# Sell More: API and event contract (v1.1, 25 Dec 2026)

Binding for all three repos. **Never invent a field.** A backend milestone may add fields only by updating this file in
all three repos in the same change. The milestone that builds each section is in brackets. **§G lists everything that was added
while building; it is as binding as the rest.**

## A. Conventions

Same as `../CONTRACT.md` §A, with these points:
- Base `https://s4b.saveful.app/api/v1`. Business routes `/sell-more/*` (business JWT), admin `/admin/sell-more/*`
  (platform admin). All 404 while `SELL_MORE_ENABLED` is off.
- Ids are `publicId` strings. Sites keep their number id. Money is `…Minor` (cents) with `currency`, **without GST**
  unless the name says `Tax` or `Total`. Times are ISO UTC, with `siteTimezone`. Dates are `YYYY-MM-DD`.
- Errors `{ statusCode, code, message, details? }`; use `code` only. Lists `?page&pageSize` (≤ 100, default 25) →
  `{ rows, pagination }`.
- **`Idempotency-Key` (uuid) is required on every POST marked 🔑.** Same key and body → same result; other body → 409.
- Edits send `version`; the wrong one → 409 `SELL_MORE_VERSION_CONFLICT` with the current record in `details`.
- `siteId` = the site the user is working as (seller's stock site, or the buyer's delivery site).
- **Everything a person can do next is in `actions[]`.** Screens show buttons from it and never work it out themselves.

### Shared shapes
```
Quantity  { units, cartons|null, pallets|null, label }              // label "3 pallets, 4 cartons"
Party     { hidden, name|null, description, businessType, suburb|null, state, verified }
          // hidden: name is null (R-SM-MKT-04). Never an organisation id
Product   { id, name, sku|null, imageUrl|null, categoryKey, storage, storageNotes, allergens[], netWeightKg|null }
          // sku is null for buyers while the seller is hidden
Format    { format: UNIT|CARTON|PALLET|WHOLE_LOT, enabled, priceMinor, minQuantity, multipleOf|null, unitsPer,
            availableQuantity, status: ACTIVE|PRICE_NEEDED|UNAVAILABLE }
Saving    { shown, percent|null, comparisonType|null, reason|null } // reason OVER_LIMIT | HIDDEN_BY_SAVEFUL
Deadline  { at, secondsLeft }                                       // from the server clock
Money     { goodsMinor, taxMinor, totalMinor, currency }
```

## B. Business API

### B.1 Setup, permissions, home  [SM2; home SM11]
- `GET /sell-more/setup` → `{ status: NONE|PENDING|APPROVED|REJECTED|SUSPENDED, reason|null, moduleOn, canSell, canBuy,
  roles: { seller, buyer }, businessType|null, descriptionPreview, steps: [{ key: BUSINESS_DETAILS|BUSINESS_TYPE|
  FOOD_REGISTRATION|PAYMENT_CARD|TERMS, state: DONE|TO_DO|NOT_NEEDED, message|null }], terms: { version, url,
  accepted }, fees: FeeTerms, sites: [{ siteId, name, state|null, ready, missing[] }], blockers: [code], actions[] }`
  `FeeTerms { commission: { calc: FLAT|TIERED, rateBps|null, tiers[] }, monthlyFeeMinor, onboardingFeeMinor,
  minimumOrderMinor, savingLimitPercent, invoicedMonthly, currency }`
- `PUT /sell-more/setup` `{ roles, businessType, contactName, contactPhone, contactEmail, abn?, foodRegistrations?:
  [{ state, number }] }` → setup
- `POST /sell-more/setup/submit` 🔑 `{ termsVersion, accepted: true }` → setup with `PENDING`
- `POST /sell-more/payment-method/setup` → `{ clientSecret }` · `GET /sell-more/payment-method` →
  `{ brand, last4, expMonth, expYear } | null` (same card as Savers' backup card)
- `GET /sell-more/members` → rows `{ userId, name, role, siteName|null, canSell, canBuy, locked }` ·
  `PUT /sell-more/members/:userId` `{ canSell, canBuy }`
- `GET /sell-more/home?siteId=` (M01, and the buyer block) → `{ organisationName, siteName, attention: [{ type:
  OFFERS|ORDERS_TO_CONFIRM|AWAITING_BUYER|PRICE_NEEDED|DELIVERIES_TO_CONFIRM|RECALL|FEES_UNPAID, count, title, detail,
  deadline|null, target }], counts: { products, listingsLive, offersOpen, ordersInProgress, purchasesActive }, month:
  { label, salesMinor, foodSoldKg, commissionMinor, monthlyFeeMinor, feeState: COVERED|TOP_UP_DUE|NOT_STARTED,
  topUpMinor, currency }, actions[] }`

### B.2 Inventory (M02, M03)  [SM3]
Products use the existing `/savers/products` routes. From SM0 these work when **either** switch is on.
- `GET /sell-more/inventory?siteId=&q=&page=` → `{ rows: [{ product, packagingLabel, lotCount, stock: Quantity|null }],
  pagination, totals: { products, lots } }` (`q` = name, SKU or batch)
- `GET /sell-more/lots?siteId=&productId=&q=&page=` → rows `Lot`
  `Lot { id, version, product, siteId, siteName, locationNote|null, batchNumber, foodDateType, foodDate|null,
  conditionNote|null, condition: GOOD|DAMAGED_PACKAGING|OTHER, surplusReason, unitsPerCarton|null, cartonsPerPallet|null,
  total: Quantity, listed: Quantity, sold: Quantity, movedOut: Quantity, available: Quantity, netWeightKg|null,
  documents: [Doc], openListingId|null, actions[] }`
  `surplusReason`: `PRODUCTION_OVERRUN|SHORT_DATED|CANCELLED_ORDER|PACKAGING_CHANGE|COSMETIC|SEASONAL|OTHER`
- `GET /sell-more/lots/:id` · `POST /sell-more/lots` 🔑 `{ productId, siteId, pallets?, cartons?, units?,
  unitsPerCarton?, cartonsPerPallet?, batchNumber, foodDateType, foodDate?, conditionNote?, condition, surplusReason,
  locationNote?, documentIds?[] }` → 201 Lot · `PATCH /sell-more/lots/:id` (+ `version`) ·
  `DELETE /sell-more/lots/:id` (only if never listed)
- `POST /sell-more/documents` `{ purpose: LOT|INVOICE|DELIVERY_PHOTO, contentType, sizeBytes }` →
  `{ documentId, uploadUrl, headers }` · `POST /sell-more/documents/:id/complete` → `Doc` ·
  `GET /sell-more/documents/:id/link` → `{ url, expiresAt }`
  `Doc { id, kind: SPEC_SHEET|FOOD_SAFETY|LAB_TEST|PHOTO|INVOICE|OTHER, label, available }` (`available: false` = after the
  order is confirmed)

### B.3 Listings (M04–M08)  [SM4]
- `GET /sell-more/listings?tab=LIVE|DRAFTS|ENDED&siteId=&page=` → rows `{ id, title, batchNumber, imageUrl, status,
  statusLabel, progress: { percent, label }, badges: { orders, offers, questions }, endsAt, leftover: Quantity|null,
  actions[] }` + `counts: { live, drafts, ended }`
- `POST /sell-more/listings` 🔑 `{ lotId, quantity: { format, amount } }` → 201 Listing (draft) ·
  `GET /sell-more/listings/:id` · `PATCH /sell-more/listings/:id` (any step's fields + `version`) ·
  `DELETE /sell-more/listings/:id` (drafts)
  `Listing { id, version, status, step, lot, product, total: Quantity, available, held, sold: Quantity, foodUse:
  HUMAN|NOT_HUMAN, formats: [Format], buyersCan: [BUY_NOW|OFFER|QUESTION], minimumOrderMinor, comparison: { type:
  NORMAL_WHOLESALE|LAST_INVOICE|LIST_PRICE, format, priceMinor, genuineConfirmed }|null, saving, youKeep: [{ format,
  amountMinor }], availableFrom, availableUntil, pickupTimes: { days[], from, to }, deliveryMethods[], freightPaidBy,
  loadingNotes|null, buyerStates: []|["VIC",…], hideSellerName, hiddenDescription, resaleLimits[], currency, actions[] }`
  (`buyerStates: []` = everywhere in the market)
- `POST /sell-more/listings/:id/check` → `{ ok, checks: [{ key: BUSINESS|QUANTITY|PRICES|DATES|DELIVERY, ok, text }],
  buyerPreview, commissionText }` (M07)
- `POST /sell-more/listings/:id/publish` 🔑 `{ version, declarationAccepted: true, termsVersion }` → Listing
- `POST /sell-more/listings/:id/pause|resume|end` 🔑 · `POST /sell-more/listings/:id/whole-lot-price` 🔑
  `{ version, priceMinor } | { version, turnOff: true }`

### B.4 Marketplace (M11, M12, D10)  [SM5]
- `GET /sell-more/market?siteId=&q=&category[]=&distanceKm=&state=&format[]=&storage[]=&delivery[]=&sort=NEAREST|
  PRICE_PER_KG|NEWEST|ENDING&page=` → `{ rows: [Card], pagination, facets: { categories: [{ key, label, count }] } }`
  `Card { id, title, imageUrl, seller: Party, price: { amountMinor, label }, available: Quantity, foodDateLabel|null,
  conditionNote|null, storage, savingPercent|null, distanceKm|null, deliveryLabel, canOffer, canBuyNow }`
- `GET /sell-more/market/:id?siteId=` → `{ …Card, product, formats: [Format], saving, minimumOrderMinor, resaleLimits[],
  pickup: { suburb, times }, freightText, storageText, loadingNotes|null, availableUntil, documents: [Doc], alreadyFlagged,
  myOpenOfferId|null, sellerAnswersWithinHours, currency, actions[] }`
- `POST /sell-more/market/:id/quote` `{ siteId, format, quantity, offerPriceMinor? }` → `{ ok, problems: [{ code, text }],
  units, goodsMinor, askingMinor, meetsMinimum, messages[], currency }` (M12 "Your order", M13 totals)
- `POST /sell-more/market/:id/flag-saving` `{ note? }` → 204
- `GET|POST /sell-more/saved-searches` · `PATCH|DELETE /sell-more/saved-searches/:id` `{ name, filters, alert }`

### B.5 Buying (M09, M13)  [SM6]
- `POST /sell-more/market/:id/buy` 🔑 `{ siteId, format, quantity, expectedGoodsMinor, expectedUnits?, deliveryMethod,
  acceptedResaleLimits[], note? }` → 201 Order (`REQUESTED`)
- `POST /sell-more/market/:id/offers` 🔑 `{ siteId, format, quantity, priceMinor, deliveryMethod, acceptedResaleLimits[],
  note? }` → 201 Offer
- `GET /sell-more/offers?role=SELLER|BUYER&state=OPEN|CLOSED&siteId=&page=` · `GET /sell-more/offers/:id`
  `Offer { id, version, listingId, title, imageUrl, other: Party, quantity: Quantity, format, status:
  OPEN|ACCEPTED|DECLINED|EXPIRED|WITHDRAWN, turn: SELLER|BUYER, round, maxRounds, askingMinor, currentMinor, rounds: [{ by,
  priceMinor, totalMinor, note|null, at }], deadline, orderId|null, currency, actions[] }`
- `POST /sell-more/offers/:id/counter` 🔑 `{ version, priceMinor, note? }` · `…/accept` 🔑 `{ version,
  expectedTotalMinor }` → Order · `…/decline` 🔑 `{ version, reason? }` · `…/withdraw` 🔑 `{ version }`
- `GET /sell-more/threads?role=&siteId=&page=` · `GET /sell-more/threads/:id?before=` · `POST /sell-more/market/:id/question`
  🔑 `{ siteId, text }` · `POST /sell-more/threads/:id/messages` 🔑 `{ text }` · `POST /sell-more/threads/:id/read`
  `Thread { id, kind: LISTING|ORDER, title, other: Party, unread, lastMessage, messages: [{ id, mine, senderLabel, text,
  at }], actions[] }`

### B.6 Orders (M10, M14, M15)  [SM7]
- `GET /sell-more/orders?role=SELLER|BUYER&tab=ACTIVE|COMPLETED&siteId=&page=` → rows `OrderRow` + `counts`
  (buyer also `month: { spentMinor, foodBoughtKg, savedMinor }` from SM11). M14 merges these rows with open offers.
- `GET /sell-more/orders/:id` → `Order { id, reference, version, role, status, statusLabel, other: Party, title,
  batchNumber|null, imageUrl, quantity: Quantity, format, unitPriceMinor, money, deliveryMethod, deliveryText, freightText,
  agreedFor|null, steps: [{ key: CONFIRMED|INVOICED|READY|DELIVERED|BUYER_CONFIRMED, state: DONE|CURRENT|TO_DO, title,
  detail }], invoice: { number, terms, documentId }|null, commission: { amountMinor, state: EXPECTED|CHARGED|FAILED|NONE,
  text }|null, delivery: { acceptedUnits, notAcceptedUnits, reason|null, details|null, photos[] }|null, deadline|null,
  autoConfirmsAt|null, threadId, recallId|null, currency, siteTimezone, actions[] }` (`commission` only for the seller)
- Seller: `POST /sell-more/orders/:id/confirm` 🔑 `{ version, agreedFor? }` · `…/decline` 🔑 `{ version, reason? }` ·
  `PUT …/invoice` `{ version, number, terms, documentId }` · `POST …/collected` 🔑 · `…/dispatched` 🔑 `{ version, carrier?,
  tracking? }` · `…/delivered` 🔑 · `…/returns` 🔑 `{ version, returnedUnits, notReturned: [{ units, reason }] }`
- Buyer: `POST …/receive` 🔑 `{ version, acceptedQuantity, format, reason?, details?, photoIds?[] }` · `…/reject` 🔑
  `{ version, reason, details?, photoIds?[] }` · `POST …/receive/preview` `{ acceptedQuantity, format }` →
  `{ acceptedMinor, notAcceptedLabel, text }`
- Either: `POST …/cancel` 🔑 `{ version, reason }`

### B.7 Fees (D08 Fees & invoices)  [SM8]
- `GET /sell-more/fees?month=YYYY-MM` → `{ month, commissionMinor, monthlyFeeMinor, covered, topUpMinor, taxMinor,
  totalChargedMinor, card: { last4 }|null, invoicedMonthly, overdueMinor, currency, actions[] }`
- `GET /sell-more/fees/charges?page=` → rows `{ id, kind: COMMISSION|TOP_UP|ONBOARDING|CREDIT, orderReference|null, month,
  amountMinor, taxMinor, totalMinor, status: SCHEDULED|PAID|RETRYING|FAILED|WAIVED|INVOICED, nextTryAt|null, invoiceUrl|null }`
- `POST /sell-more/fees/pay-now` 🔑 → fees

### B.8 Leftovers and recalls (M16, M17A, M17B)  [SM9]
- `GET /sell-more/listings/:id/leftover` → `{ title, endedAt, listed, soldAndDelivered, inOpenOrders, cancelledOrReturned,
  leftOver: Quantity, weightKg|null, foodDate|null, options: [{ key: SELL_AGAIN|SAVERS|CONNECT|RECORD, available, reasons[] }],
  handled: [{ key, quantity, at }] }`
- `POST …/leftover/sell-again` 🔑 `{ quantity, split? }` → Listing (draft) · `…/savers` 🔑 `{ units, format, siteId,
  retailLabelsConfirmed, resaleLimitConfirmed? }` → `{ prefillToken, saversListing }` (opens B06; units leave on publish) ·
  `…/donate` 🔑 `{ units, weightKg, pickupFrom, pickupBy, declarationAccepted }` → `{ foodListingId }` · `…/record` 🔑
  `{ entries: [{ units, outcome: ANIMAL_FEED|COMPOST|LANDFILL|OTHER, note? }] }`
- `POST /sell-more/recalls/preview` `{ productId, batchNumber }` → `{ buyers, cartons, units, openOrders, listings,
  saversAffected, contact }` · `POST /sell-more/recalls` 🔑 `{ productId, batchNumber, reason, instructions, contact: { name,
  phone, email }, legalConfirmed: true }` → 201 Recall
- `GET /sell-more/recalls?role=SELLER|BUYER` · `GET /sell-more/recalls/:id` → `{ id, role, productName, batchNumber,
  sellerName, reason, instructions, sentAt, contact, acknowledged: { done, total }, purchases: [{ orderId, reference,
  quantity, detail }], updates[], actions[] }` · `POST …/acknowledge` 🔑 · `POST …/updates` 🔑 `{ text }`

### B.9 Reports (D08)  [SM11]
All take `from, to, siteId?, category?, buyer?` and, for enterprise, `groupId|clusterId|territoryId`.
- `GET /sell-more/reports/overview` → `{ salesMinor, salesChangeMinor, youKeepMinor, commissionLabel, ordersCompleted,
  partDeliveries, foodSoldKg, unknownWeightUnits, sellThroughPercent, buyers, repeatBuyers, weeks: [{ from, salesMinor }],
  outcomes: [{ key: BUSINESSES|SAVERS|CONNECT|RECORDED, kg }], fees, recentOrders[], attention: [{ key, count, target }] }`
- `GET /sell-more/reports/listings|orders|buyers|food` (paged rows) and the same path with `.csv`

### B.10 Notification settings  [SM10]
Existing `/savers` notification preferences endpoint, with the new types and `group: "SELL_MORE"`. ★ types are returned
with `locked: true`.

### B.11 Modules (D06, D07)  [SM0, SM1]
Existing routes (`../CONTRACT.md` B.8, §E). Changes: switching `SELL_MORE` on or off never creates a charge;
`sellMore` gains `terms: FeeTerms`, `startsOn|null`; the agreement body accepts tiers.

## C. Admin API  [SM2 businesses; SM1 settings; the rest SM11]
Every write needs `reason` (3–500 characters) and is audited in area `SELL_MORE`.
- `GET /admin/sell-more/overview?from&to&market&category&businessType` → `{ salesMinor, changePercent, revenueMinor,
  commissionMinor, feesMinor, completedOrders, partDeliveries, foodSoldKg, sellers, payingSellers, buyers, repeatBuyers,
  weeks[], categories: [{ key, label, percent }], checks: [{ key: AWAITING_APPROVAL|DISPUTES|RECALLS|SAVINGS_HIDDEN|
  FAILED_CHARGES|STUCK_ORDERS, count }], topSellers[] }` + `/top-sellers.csv`, `/overview.csv`
- `GET /admin/sell-more/businesses?status=&q=` · `GET …/businesses/:orgId` · `POST …/approve|reject|suspend|unsuspend`
- `GET /admin/sell-more/listings` · `POST …/listings/:id/remove` · `GET …/saving-flags` ·
  `POST …/saving-flags/:id/resolve` `{ decision: HIDE|KEEP }`
- `GET /admin/sell-more/orders?q=&status=` · `GET …/orders/:id` (timeline, delivery report, charges)
- `GET /admin/sell-more/recalls` · `POST /admin/sell-more/recalls` (B.8 body + `organisationId`)
- `GET /admin/sell-more/charges?status=` · `POST …/charges/:id/retry|waive|credit` `{ amountMinor? }`
- `GET /admin/sell-more/markets` · `GET|POST …/markets/:code/settings` `{ onboardingFeeMinor, monthlyFeeMinor, freeMonths,
  commission: { calc, rateBps, tiers[] }, minimumOrderMinor, savingLimitPercent, answerHours, maxRounds, confirmBusinessDays,
  holidays[], notHumanEnabled, effectiveFrom }` · `GET …/history` · `POST /admin/sell-more/markets` (add market)
- `GET /admin/sell-more/overrides` · `POST /admin/organisations/:orgId/sell-more-terms` `{ monthlyFeeMinor?, commission?,
  onboardingFeeMinor?, invoicedMonthly?, effectiveFrom }`

## D. Error codes
| HTTP | Codes |
|---|---|
| 400 | `SELL_MORE_INVALID_QUANTITY`, `SELL_MORE_INVALID_PRICE`, `SELL_MORE_INVALID_DATES`, `SELL_MORE_BELOW_MINIMUM`, `SELL_MORE_PACKAGING_REQUIRED`, `SELL_MORE_DECLARATION_REQUIRED`, `SELL_MORE_RESALE_LIMIT_REQUIRED`, `SELL_MORE_REASON_REQUIRED`, `SELL_MORE_CONTACT_IN_TEXT`, `SELL_MORE_FILE_NOT_ALLOWED`, `SELL_MORE_IDEMPOTENCY_KEY_REQUIRED` |
| 403 | `SELL_MORE_NOT_APPROVED`, `SELL_MORE_SUSPENDED`, `SELL_MORE_MODULE_OFF`, `SELL_MORE_VIEW_ONLY`, `SELL_MORE_NO_PERMISSION`, `SELL_MORE_TERMS_REQUIRED`, `SELL_MORE_CARD_REQUIRED`, `SELL_MORE_FEES_OVERDUE`, `SELL_MORE_MARKET_NOT_LIVE` |
| 404 | `SELL_MORE_NOT_FOUND` (also for no access) |
| 409 | `SELL_MORE_VERSION_CONFLICT`, `SELL_MORE_IDEMPOTENCY_CONFLICT`, `SELL_MORE_INSUFFICIENT_STOCK`, `SELL_MORE_PRICE_CHANGED`, `SELL_MORE_NOT_AVAILABLE`, `SELL_MORE_OWN_LISTING`, `SELL_MORE_REGION_NOT_ALLOWED`, `SELL_MORE_OFFER_EXISTS`, `SELL_MORE_OPEN_LIMIT`, `SELL_MORE_NOT_YOUR_TURN`, `SELL_MORE_NO_ROUNDS_LEFT`, `SELL_MORE_EXPIRED`, `SELL_MORE_WRONG_STATUS`, `SELL_MORE_DUPLICATE_BATCH`, `SELL_MORE_LOT_IN_USE`, `SELL_MORE_LEFTOVER_NOT_READY`, `SELL_MORE_FEE_NOT_SET` |
| 429 | `SELL_MORE_RATE_LIMITED` (`details.retryAfterSeconds`) |

## E. Live updates (socket.io namespace `/sell-more`)  [SM10]
Sign-in as in `../CONTRACT.md` §J. The server puts each connection in its own organisation's room; the client can't choose.
Events carry ids only, and the client reloads: `order.changed { orderId, status }`, `offer.changed { offerId, status }`,
`thread.message { threadId }`, `listing.changed { listingId, status }`, `recall.created { recallId }`,
`setup.changed { status }`. Screens also refresh every 30 seconds while open.

## F. Push
`data: { type, targetId, siteId, deepLink }`, types in SPEC §12. Links: `savefulbusiness://sell-more/setup`,
`/listings/:id`, `/offers/:id`, `/orders/:id`, `/purchases/:id`, `/threads/:id`, `/recalls/:id`, `/fees`, `/market/:id`.
Email links use the portal paths in `DESIGN.md` §4.

## G. Added while building (v1.1)
Only what §A–§F don't say yet. How things behave is in svforb `docs/savers/sell-more/api/SM0.md` to `SM12.md`.

### G.1 Words in `actions[]`
Setup `EDIT_SETUP, SUBMIT_SETUP, MANAGE_MEMBERS, SAVE_CARD` · home `LIST_STOCK` · lot `EDIT, DELETE, CREATE_LISTING, RECALL` ·
listing `EDIT, DELETE, PUBLISH, PAUSE, RESUME, END, WHOLE_LOT_PRICE, LEFTOVER, RECALL` · market `BUY_NOW, OFFER, QUESTION,
FLAG_SAVING` · offer `ACCEPT, COUNTER, DECLINE, WITHDRAW, REPLY` · order (seller) `CONFIRM, DECLINE, INVOICE, COLLECTED,
DISPATCHED, DELIVERED, RETURNS, CANCEL, MESSAGE, RECALL`, (buyer) `RECEIVE, REJECT, CANCEL, MESSAGE` · recall `ACKNOWLEDGE,
MESSAGE, ADD_UPDATE` · fees `PAY_NOW` · admin `APPROVE, REJECT, SUSPEND, UNSUSPEND, REMOVE, HIDE, KEEP, RETRY, WAIVE, CREDIT`.

### G.2 Extra fields and parameters
| Where | Added |
|---|---|
| Setup | `contactName, contactPhone, contactEmail, abn, foodRegistrations[]` (null or `[]` unless head office). `sites[].missing`: `STATE, MARKET, LOCATION, FOOD_REGISTRATION` |
| Home | `attention[].role` SELLER\|BUYER; `target { id }\|null` |
| Documents | request `kind`; on `PATCH` of a lot `documentIds` is the full list |
| Listing | `statusLabel, pauseReason (SELLER\|MODULE_OFF\|SUSPENDED\|FEES_OVERDUE), weightKg, platformMinimumMinor, notHumanAvailable, commissionText, endsAt, siteTimezone`; row `version, siteId, siteName, siteTimezone`; check `termsVersion, termsUrl` |
| Card | `price.format, price.currency, currency` |
| Market detail | `deliveryMethods[], freightPaidBy, savingFormat, unitsPerCarton, cartonsPerPallet, maxRounds`; `product.id` is the listing's id |
| Quote | `taxMinor, totalMinor, available`. **Do not show `taxMinor` or `totalMinor` of a quote or an order**: they use the flat market rate, and most basic food is GST-free (Q13) |
| Saved search | `siteId?` |
| Offer | `askingMinor`, `currentMinor` are totals; per unit: `askingPriceMinor, currentPriceMinor, counterRange { fromMinor, toMinor }\|null`. Also `formatQuantity, weightKg, threadId, closeReason` |
| Thread | `role, reference, listingId, orderId, hasMore`; in lists `messages: []` |
| Order | `productId\|null` (seller only), `contact { name, phone, email }\|null, documents[], pickup, deliverTo, agreedFrom, agreedTo, carrier, tracking, note, closeReason, closedBy, receive { format, orderedQuantity, pricePerFormatMinor }`; `confirm` also takes `agreedFrom, agreedTo` (`HH:mm`) |
| Lists | `?listingId=` on orders and offers, `?kind=LISTING\|ORDER` on threads |
| Orders list | `counts { active, completed }`; buyer `month { label, spentMinor, foodBoughtKg, savedMinor, currency }\|null` |
| Fees | `salesMinor, closed, started, blocked, card.brand`; charges `?month=` and `description, orderId, currency, createdAt, paidAt` |
| Leftover | `batchNumber, siteId, siteTimezone, unitsPerCarton, netWeightKg, foodDateType, resaleLimits`; option `SAVERS` has `sites [{ id, name }]`. `sell-again` `quantity` = products or `{ format, amount }` |
| Recall | preview `productName, batchNumber, foodDateLabel`; recall `initiatedBy, result { listingsRemoved, requestsClosed, ordersCancelled, savers { state } }`; purchase `threadId, acknowledgedAt, buyerName` |
| Reports | `period, timezone, currency`; overview `commissionMinor, outcomes[].label`; rows and `totals`: `api/SM11.md` |
| Modules (B.11) | `sellMore.termsActive`; the same three (`terms, termsActive, startsOn`) on the admin fee preview |

### G.3 Extra routes and filters
- Admin: `POST /admin/sell-more/recalls/preview` · `GET …/recalls/:id` · `POST …/recalls/:id/updates` ·
  `GET …/orders?check=DISPUTES|STUCK_ORDERS` · `GET …/listings?savingHidden=true` · `GET …/saving-flags?status=OPEN|HIDDEN|KEPT` ·
  `GET …/charges?q=`. `Market` and `Settings` shapes: `api/SM1.md`.
- Savers: `POST /savers/listings` takes `prefillToken` (from `leftover/savers`). `GET /mfc/insights` has a `sellMore` block for approved sellers.

### G.4 Notification settings (replaces B.10)
`GET /savers/notification-preferences` keeps `types` (Savers) and adds, only for people who sell or buy, `sellMore: [{ type, label,
group: "SELL_MORE", locked, channel }]`. No choice yet = `BOTH`. Changing a locked one is 400.

### G.5 Live updates
Also `ready {}` once signed in, and `charge.changed {}` to the seller. `recall.created` comes again when a recall is confirmed or updated.

### G.6 Push and email
`data` also has `organisationId`. Email links add `?order=`, `?offer=`, `?thread=`, `?recall=` or `?listing=` to the portal path.
