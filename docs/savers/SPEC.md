<!-- Synced copy of ~/Documents/saveful/savers-milestones/SPEC.md. Edit the master, then run scripts/sync-docs.sh. -->

# Saveful Savers — Product and Platform SPEC (v1.0)

> **Source of truth for every repo.** Built from *Saveful Savers Technology Development Brief v1.8*
> (12 Dec 2026), the Canva deck *Saveful Savers draft screens* (51 pages) and the screen pack
> *Saveful-Savers-and-Sell-More-screens-v1.8* (B00–B24, C01–C15, D01–D11, M01–M17B).
> Where the brief and a mock-up disagree, **the brief wins** (brief §4.3). Mock-up values, dates and names
> are illustrative.
>
> Copies of this file live in every repo at `docs/savers/SPEC.md`. The master is
> `/Users/basirkhan/Documents/saveful/savers-milestones/SPEC.md`. **If the contract must change, change the
> master first, then re-copy it to all six repos in the same change** (`savers-milestones/scripts/sync-docs.sh`).

Companion files (same folder): `ARCHITECTURE.md` (who owns what, data model, flows), `CONTRACT.md`
(every API and event), `DESIGN.md` (colours, fonts, screens), `TESTING.md` (quality gates),
`TRACEABILITY.md` (every screen and brief section → milestone).

Rule IDs (`R-…`) are cited in code comments and tests where the rule is enforced, e.g. `// R-ORD-07`.

---

## 0. Scope of this round

| In scope (build now) | Later (designed, not built) |
|---|---|
| Saveful Savers Phase 1 (brief Parts A–E) across 6 repos | Sell More screens and flows (brief Part F, M01–M17B, D08–D11) — see `milestones/7-sell-more-later.md` |
| The **seven shared foundations** (brief §35) so Sell More adds without rework | Courier delivery (Phase 2, brief §30) — only `fulfilmentType` is stored now |
| Savers analytics for the Saveful app admin (D04) in saveful-india-web | Xero/MYOB exports (Phase 2), barcode scanning, intelligent pricing |
| Desktop D01–D03, D05–D07 + retailer browser workflows in Saveful-enterPrise | Prices outside Australia (open decision) |

**Launch market:** Australia (`AU`, `AUD`, GST). Everything market-specific is a **setting on the Market
record**, never a code constant, so New Zealand / UK are configuration (brief §2 "Build globally,
configure locally", §26).

**Not Saveful for Business analytics in saveful-india-web.** saveful-india-web gets only the D04 Savers
tab (marketplace + consumer engagement). Business-facing analytics (D01–D03) live in Saveful-enterPrise
and the business app (B17–B23).

---

## 1. Glossary

| Term | Meaning |
|---|---|
| **Business / retailer** | A Saveful for Business `Organisation` of type `BUSINESS_SINGLE`, `BUSINESS_MULTI` or `FARMER_PRODUCER` selling on Savers. The **seller of record** (brief §17 Receipts). |
| **Site** | A physical store / collection point (`Site`). Listings, collections and payouts reporting are per site. |
| **Consumer / customer** | A Saveful for People user (sv1 `User`). Identified in svforb only by an opaque `consumerRef` = sv1 user id. |
| **Saver Bag** | A bundle with a declared **minimum retail value**; contents may vary (brief §7.1). |
| **Saver Item** | A specific product with a genuine **normal retail price** (brief §7.2). |
| **Listing** | One offer of a Saver Bag or Saver Item for one site, one collection window. |
| **Product** | A reusable record ("My Products", B04A/B04B/B04C). Bag templates are products of kind `BAG`. Shared foundation #3. |
| **Order** | One consumer purchase at one site. Contains ≥1 **order line** (same retailer, compatible windows — brief §17). |
| **Purchaser** | The consumer who paid. Always gets the receipt and refunds. |
| **Food recipient** | Who gets My Kitchen / Make / rating: the purchaser, except for a **gift**, where it is the gift recipient (brief §18.2). |
| **Collector** | Who physically collects: purchaser, a **nominated collector** (not a gift) or the gift recipient. |
| **Collection authorisation** | The right to see the live collection screen (C10) and swipe. One per allowed collector; revocable. |
| **Redemption** | The single atomic server action that marks an order collected (consumer swipe, or retailer fallback via code). |
| **Payout** | The transfer of the business share to the business's Stripe connected account, initiated on redemption or another eligible final outcome. |
| **Outcome** | What physically happened to food: sold & collected, donated, no-show, withdrawn, other. Foundation #6. |
| **Market** | Country configuration (currency, tax, commission, timers, wording). |
| **Module** | Make Food Count (MFC), Saveful Connect (CONNECT), Saveful Savers (SAVERS), Sell More (SELL_MORE). Foundation #1. |

---

## 2. Roles and permissions  (brief §4, §27 Roles)

Existing svforb roles are reused. Savers permissions are derived, not new roles, except where noted.

| Capability | Single-site owner / ORG_ADMIN | Multi-site HQ (ORG_ADMIN, ENTERPRISE SUPER_ADMIN) | SITE_ADMIN | STAFF | ENTERPRISE_ADMIN (view-only) | PLATFORM_ADMIN |
|---|---|---|---|---|---|---|
| Activate Savers (B00), payout onboarding | ✅ | ✅ (central, any site) | ❌ | ❌ | ❌ | support only |
| Create/edit products (My Products) | ✅ | ✅ (shared library) | ✅ own site | ✅ own site (R-PERM-03) | ❌ | ❌ |
| Create/publish/edit listings | ✅ | ✅ any site | ✅ own site | ✅ own site | ❌ | moderate/remove |
| Collections, verify code, handover | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| Close Savers for today (B10.1) | ✅ | ✅ | ✅ | ❌ (R-PERM-04) | ❌ | ✅ |
| Payments / net earnings (B22, D02) | ✅ | ✅ | ✅ own site | ❌ | ✅ read | ✅ |
| Customer issues reply (B24) | ✅ | ✅ | ✅ | ❌ | ✅ read | resolve |
| Switch modules (D07) | — | ✅ own org (enterprise admin) | ❌ | ❌ | ❌ | ✅ (D06) |
| Commercial settings (D05), plans (D06) | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |

- **R-PERM-01** Every Savers query resolves the caller's reachable site ids on the server (existing
  `siteAccess` / `UserScope` resolvers) and filters by them. Out of reach → **404**, never 403-with-data.
- **R-PERM-02** View-only enterprise roles (`ENTERPRISE_ADMIN`) get 403 `SAVERS_VIEW_ONLY` on writes
  (reuse `assertNotViewOnly`).
- **R-PERM-03** STAFF may create products only for their own site; org-wide (shared library) products
  need ORG_ADMIN / HQ.
- **R-PERM-04** Store closure and refund-causing actions need SITE_ADMIN or above.
- **R-PERM-05** Charity and FARMER_CONSUMER org types, and drivers, get 404 on every `/savers` route.
- **R-PERM-06** Seller/Buyer permissions for Sell More (brief §27) are added to the **permission model now**
  as `canSell` / `canBuy` flags on `OrgMemeberShip` defaulting to false, unused until Sell More.

---

## 3. Markets and settings  (brief §21, §23, §26, D05)

All values below are columns on `Market` (svforb). **Seeded for AU** with the values shown. Each change is
**effective-dated, needs a reason, applies to new orders only, and is written to the Platform Audit Log**
(brief §21, D05). Orders **snapshot** every rate they use (R-MKT-02).

| Setting | AU launch value | Rule |
|---|---|---|
| `currency` | AUD | Minor units (cents) everywhere. |
| `timezoneDefault` | Australia/Melbourne | Display/scheduling uses the **site's** IANA timezone (`Site.timezone`); market tz is the fallback. |
| `taxName` / `taxRateBps` | GST / 1000 (10%) | Customer prices **include** GST; business prices exclude GST (brief §21.1). |
| `commissionBps` | 2000 (20%) | Of **net** transaction value (after processing fee). Enterprise override per org (D06). |
| `donationEnabled` / `donationShareBps` / `donationRecipientName` | true / 1000 (10% of Saveful's commission) / "Thankful for Farmers (Thankful Foundation)" | Comes from Saveful's share only (brief §21). |
| `estimatedFeeBps` + `estimatedFeeFixedMinor` | 175 + 30 | Only for the "You receive about…" estimate (B00, B06A/C). Real fee comes from Stripe. |
| `cancellationCutoffMinutes` | 120 | Consumer full refund up to 2 h **before window opens** (R-ORD-20). |
| `noShowGraceMinutes` | 30 | After window **ends** (R-ORD-30). |
| `reservationTtlSeconds` | 600 | Checkout stock hold (R-INV-05). |
| `issueReportWindowHours` | 24 | After window ends (brief §23). |
| `purchaseLimitsEnabled` / `defaultMaxPerCustomer` | false / null | Off by default (brief §17). Listing can set its own max. |
| `minBagDiscountBps` / `minItemDiscountBps` | null / null | **Open decision** (brief §31). Null = not enforced. Proposed 5000 / 2000. |
| `minOrderTotalMinor` | null | Open decision (brief §31). |
| `noShowFlagThreshold` / `issueFlagThreshold` / `flagWindowDays` | 3 / 3 / 90 | Auto-flag for review; **never auto-ban** (brief §23). |
| `allergenLabels` | AU list (gluten, egg, milk/dairy, soy, sesame, peanut, tree nuts, fish, crustacea, mollusc, lupin, wheat, sulphites) | Market-specific allergen wording, no fixed global count (brief §7.1). UI shows top 6 + "More". |
| `dateRules.noTimeUseByMeans` | "23:59 local" | If a use-by date has no time, apply this local rule — never invent a time silently (brief §7.3). |
| `status` | LIVE | DRAFT / LIVE / NOT_SET_UP (D05). Listings only publish in LIVE markets. |

- **R-MKT-01** A site's market = its organisation `region` mapped to a Market (`AU`→AU). Sites in a market that
  is not LIVE cannot activate Savers.
- **R-MKT-02** On order creation copy into the order: `commissionBps` (after enterprise override),
  `donationShareBps`, `donationEnabled`, `donationRecipientName`, `cancellationCutoffMinutes`,
  `noShowGraceMinutes`, `taxRateBps`, currency. Later setting changes never alter existing orders.
- **R-MKT-03** Settings with `effectiveFrom` in the future are stored as pending rows; the resolver picks the
  row with the greatest `effectiveFrom <= now()`.

---

## 4. Business activation  [B00]  (brief §4, §4.4)

Activation is per **organisation** with a per-**site** participation list.

Checklist (B00, each step shows Done / Verify / To do):

1. **Business details** — from the existing Saveful for Business account: name, logo, ABN (`registrationNumber`),
   address/geo per site, contact. Done if all required fields exist; otherwise deep-links to edit profile.
2. **Payout account** — Stripe Connect **Express** onboarding via an Account Link (opens in browser, returns to
   the app by deep link). Status mirrors Stripe `charges_enabled && payouts_enabled && no requirements due`.
3. **Food safety declaration** — tick + text version; plus **food business registration / licence number**
   (required where the state requires it — a per-state setting, default required in all AU states) and a
   **public & product liability insurance confirmation** tick (brief §4.4; level of cover TBC by lawyers,
   so only a confirmation is stored).
4. **Sites selling on Savers** — choose participating sites (HQ can activate centrally). Each site needs
   collection hours, collection instructions, timezone and geolocation.
5. **Terms** — unchecked box "I agree to the Saveful Savers terms for businesses" showing the **commission %
   for its market** and the example "$10.00 sale → You get $7.60".

- **R-ACT-01** `Activate Saveful Savers` is enabled only when steps 1–4 are complete **and** the box is ticked.
  Listing stays unavailable until activation, with a clear status and next step (brief §4.4).
- **R-ACT-02** Store `SaversActivation` with terms version, accepting user, timestamp, IP/user agent,
  commission shown (bps). A new terms version requires re-acceptance before the next listing.
- **R-ACT-03** Verification state is stored **once on the organisation** (`OrganisationVerification`,
  foundation #5) — ABN, ABN check status, GST registered flag, food registration number per state,
  insurance confirmed, documents — and reused later by Sell More.
- **R-ACT-04** Stripe `account.updated` webhooks update payout status; losing `payouts_enabled` raises the
  business notification "Verification status changed" and blocks **new** listings (paid orders continue).
- **R-ACT-05** Savers module must be switched on for the org and the site (foundation #1, §11).

---

## 5. Products and listings  [B03–B08, B04C]  (brief §7, §8, §9)

### 5.1 Product (My Products; foundation #3)
Fields: `kind` (BAG | ITEM), `name`, `description`, `categoryKey` (taxonomy §5.4), `foodType`
(READY_TO_EAT | INGREDIENT | MIXED — MIXED only for bags), `imageUrl` (upload or standard Saveful image),
`typicalContents[]` (bags, optional chips: Fruit, Vegetables, Herbs, Bakery…), `allergens[]` (items: product-
specific; bags: `mayContainAllergens` flag + optional specific list), `dietary[]`, `storage`
(AMBIENT | CHILLED | FROZEN) + `storageNotes`, `netWeightKg` (optional; required for kg reporting),
`packaging` (`itemsPerCarton`, `cartonsPerPallet` — optional, used by Sell More), `sku`, `gtin` (optional,
future barcode — brief §8.4), `defaultMinRetailValueMinor` (bags) / `defaultNormalPriceMinor` (items),
`defaultSaverPriceMinor`, `scope` (ORG shared library | SITE), `siteId?`, `archivedAt`.

- **R-PRD-01** "Save for future listings" on B05A/B05C creates/updates a Product. Listing from a saved product
  pre-fills B06A/B06C; every listing **re-confirms** quantity, prices, dates and collection (brief §8.1).
- **R-PRD-02** B04A/B04B list saved products with search; **Edit details** → B04C; **List it** → B06A/B06C.
  If none exist, go straight to B05A/B05C (brief §8.1).
- **R-PRD-03** B04C shows one stock balance across modules: stock today, listed on Savers, listed on Sell More,
  offered on Connect, not listed (foundation #3). Stock fields are optional for Savers-only businesses.
- **R-PRD-04** Head office shared library (brief §8.3): ORG-scope products visible to all participating sites;
  sites set local price/quantity/collection.

### 5.2 Listing fields
Common: `productId?`, snapshot of product fields at publish (name, description, image, category, foodType,
allergens, dietary, storage), `siteId`, `quantityTotal`, `saverPriceMinor`, `collectionStart`, `collectionEnd`
(site-local, stored as UTC instants), `availableFrom` (default now), `foodDateType` (USE_BY | BEST_BEFORE |
NOT_APPLICABLE), `foodDate` (date) + optional `foodDateTime`, `instructions` (storage & collection,
optional), `maxPerCustomer?`, `batchNumber?` (for recalls), `fulfilmentTypesAllowed` (`SELF_COLLECT` only at launch).
Bag: `referencePriceMinor` (= minimum retail value), `mayContainAllergens`, `typicalContents[]`.
Item: `referencePriceMinor` (= normal price), `allergens[]` (required answer: list or explicit **None**).

### 5.3 Calculations shown to the business (B06A/B06C/B07)
- `savingMinor = referencePriceMinor − saverPriceMinor`; `savingPct = round(saving / reference × 100)`
  (brief §7.2 example: $24→$8 = 67%; $12→$6 = 50%).
- "You receive about $X per bag/item" = `estimateBusinessShare(saverPrice, market, org)` =
  `round((saverPrice − (saverPrice×estimatedFeeBps/10000 + estimatedFeeFixed)) × (1 − commission))`.
  Label: "After an example processing fee and Saveful's N% commission. Paid when the customer collects."

### 5.4 Category taxonomy (B05C.1 / C02.3)
Code-served config (like MFC taxonomy), market-overridable labels:
`SANDWICHES_WRAPS` Sandwiches & Wraps · `BAKERY` Bakery · `FRUIT_VEG` Fruit & Vegetables · `DAIRY_EGGS` Dairy &
Eggs · `MEAT_SEAFOOD` Meat & Seafood · `PREPARED_MEALS` Prepared Meals · `PANTRY` Pantry & Dry Goods ·
`DRINKS` Drinks · `OTHER` Other. Business types (consumer filter "Business type") come from `Organisation.venueType`.

### 5.5 Validation and food safety  (brief §7.3)
- **R-LST-01** `saverPrice > 0`; `saverPrice < reference price` (min retail value / normal price); integers in minor units.
- **R-LST-02** `quantityTotal` integer ≥ 1 (≤ 999).
- **R-LST-03** `collectionEnd > collectionStart`; `collectionStart ≥ availableFrom`; window ≤ 24 h; window
  inside the site's collection hours **warns** (not blocks).
- **R-LST-04** **Use-by**: `collectionEnd ≤ useBy instant` (date + time, or date + market rule). Supermarket example
  "collection window can't run past the use-by". Reject with `SAVERS_WINDOW_AFTER_USE_BY`.
- **R-LST-05** Best-before: disclosed to consumers; collection after best-before allowed only if the market rule
  allows (AU: allowed, disclosed).
- **R-LST-06** If market `minBagDiscountBps/minItemDiscountBps` is set, enforce it (`SAVERS_DISCOUNT_TOO_LOW`).
- **R-LST-07** B07A/B07B: Publish is disabled until the **unchecked** declaration is ticked ("I confirm this
  listing is accurate, the food is safe and stored correctly, and I accept the Saveful Savers Terms & Conditions").
  Store `ListingDeclaration` (listing, user, timestamp, terms version) (brief §7.2).
- **R-LST-08** A generic "may contain allergens" warning never replaces required disclosures; unknown dietary
  info must not imply suitability (consumer UI shows "None listed by the shop", never "allergen free").
- **R-LST-09** Expired offers are removed automatically (§5.6). Relisting or donating requires a **fresh safety
  confirmation**.
- **R-LST-10** Site must be activated, module on, market LIVE, payout account verified (R-ACT-04).

### 5.6 Listing lifecycle  (brief §28)

```
DRAFT ──publish──► SCHEDULED ──availableFrom──► LIVE ──(qty sold = total)──► SOLD_OUT
                                     │  ▲                                   │
                                pause│  │resume                             │
                                     ▼  │                                   ▼
                                   PAUSED                         window end ──► ENDED
LIVE / PAUSED ──collectionEnd reached──► ENDED
any non-final ──withdraw all unsold──► WITHDRAWN (if nothing sold) / ENDED (if some sold)
any non-final ──admin remove / recall──► REMOVED
LIVE / SCHEDULED ──site Savers switched off (R-MOD-04) / org suspended / store closed──► PAUSED (with `PauseReason`)
ENDED with remaining > 0 ──► outcome choice (B16): RELISTED (new listing) | DONATED (Connect) | CLOSED
```

- `PARTIALLY_SOLD` is **derived** (`sold > 0 && remaining > 0`), not stored. B09 tabs: Active (LIVE, incl.
  partial), Scheduled, Paused, Sold out, Ended (ENDED / WITHDRAWN / REMOVED).
- **R-LST-20** A delayed job at `availableFrom` flips SCHEDULED→LIVE; a delayed job at `collectionEnd` flips to
  ENDED; a 5-minute sweep repairs missed transitions (idempotent, as in `listing.worker.ts`).
- **R-LST-21** Listing "about to expire" business notification: 30 min before `collectionEnd` if remaining > 0.
- **R-LST-22** Relisted units are **not** counted as newly identified surplus (brief §9.2): the new listing
  carries `relistOfId`, and reporting counts the root listing's units once.

### 5.7 Manage listing  [B10]  (brief §9.2)
- **R-LST-30** Price and quantity change apply to **unpurchased** stock only. One **Save Changes** action.
  `newQuantityTotal ≥ sold + reserved` (`SAVERS_QTY_BELOW_COMMITTED`). Paid orders keep their price.
- **R-LST-31** Pause hides from consumers; paid orders stay. Resume re-checks R-LST-03/04.
- **R-LST-32** Withdraw unsold food: `quantityWithdrawn` absorbs every unsold, unreserved unit so `remaining = 0`;
  `quantityTotal` keeps what was listed (decided in S5) and reserved units are still honoured until expiry; records a
  `StockMovement(WITHDRAWN)` and an outcome; audit trail.
- **R-LST-33** Donate remaining food → §10.2 (Connect handoff).
- **R-LST-34** Every change writes `ListingEvent` (actor, before/after JSON).

### 5.8 Listing efficiency  (brief §8.2, Phase 1 "basic")
- Duplicate listing (copy into new draft) · Scheduled publishing (`availableFrom` in future) · Default collection
  window per site (pre-fills B06) · Image library (standard Saveful images per category) · Quick quantity update
  (B10) · Pause / store closure (§5.9).
- **Basic recurring listings**: a `RecurringListingRule` (product, site, weekdays, window, price, qty) generates
  **DRAFT/SCHEDULED** listings 24 h ahead; each generated listing needs the business to **confirm** (push
  "Confirm today's Bakery Bag") unless the rule has `autoPublish` — and even then the safety declaration is the
  rule's stored declaration renewed every 7 days (brief §8.2 "must not remain available where a retailer cannot
  fulfil").
- **Basic bulk**: bulk product upload by CSV (web) and bulk list "select several saved items → set window once →
  per-row price/qty → publish all" (web first, app later). CSV columns in `CONTRACT.md §B.9`.

### 5.9 Close Savers for today  [B10.1]  (brief §8.2, §23)
- Shows paid orders to be cancelled (reference, food, qty, amount), the live listings to be paused, required
  reason (Closing early / Ran out / Emergency / Other + note), and "When your business cancels, the payment
  processing fee on each refund is charged to you."
- **R-CLS-01** Confirm → in one transaction: pause all site listings for today, cancel scheduled listings for
  today, mark every non-final paid order for today `CANCELLED_BY_BUSINESS`, then (after commit) full refund each
  via the payment provider (idempotent per order), notify each purchaser ("store closed and order refunded"),
  charge the processing fees to the business (§8.5).
- **R-CLS-02** Reopening never republishes expired or unsafe food automatically.

### 5.10 Exclusive inventory and stock controls  (brief §9, §9.1, §9.2, §27)
- **R-INV-01** Listed quantity is **exclusive to Savers** while the listing is active; purchases only through the
  Saveful app (no till sales). Saveful is the source of truth for listed quantity, orders and collections.
- **R-INV-02** Invariant enforced by a DB CHECK and by every write:
  `quantitySold + quantityReserved + quantityWithdrawn ≤ quantityTotal`; `remaining = total − sold − reserved − withdrawn`.
- **R-INV-03** All stock-changing writes lock the listing row (`SELECT … FOR UPDATE`, rows locked in id order when
  several) inside one transaction. No read-modify-write outside a lock.
- **R-INV-04** Successful payment converts the reservation: `reserved −= n`, `sold += n` (same transaction as the
  order status change). Cancellation/refund before the window ends returns units to `remaining` only if the listing
  is still LIVE or PAUSED.
- **R-INV-05** Checkout reserves stock for `reservationTtlSeconds` (snapshot). Unpaid reservations are released by a
  delayed job plus a 1-minute sweep; the consumer sees the expiry time. Simultaneous purchase of the last units can
  never oversell (E1).
- **R-INV-06** Withdrawals, relists and donations write `StockMovement` rows (audit trail); relisted units are not new
  surplus (R-LST-22).

---

## 6. Consumer discovery  [C01–C05]  (brief §14, §15)

- **R-DSC-01** Discovery is a geo query (PostGIS) on LIVE listings within radius of a point: current location,
  saved location, or a searched place. Default radius 5 km; options 1, 2, 5, 10, 20 km.
- **R-DSC-02** Cards show: retailer, distance, bag/item name, saver price, original value (strike-through), "Save $X",
  collection window ("Today, 3 to 5 pm"), remaining quantity ("3 left"). Whole card tappable → View offer.
- **R-DSC-03** Filters (C02.2): distance, price & savings, food type, collection time (Now / Today / Tomorrow /
  Any), food category (C02.3, multi), business type, use-by date (Any / Today / Tomorrow+), dietary preferences
  (only where reliable — listing has explicit dietary tags), favourite shops only. Tabs: All / Saver Bags /
  Saver Items. Apply / Clear all. Sort: nearest (default), ending soonest, biggest saving, lowest price.
- **R-DSC-04** Sold-out / ended / paused listings are hidden; a listing opened from a link or notification that is
  no longer available shows "This offer is no longer available" (brief §15.2, §16).
- **R-DSC-05** No location permission → nominated location search (C03). Never require continuous tracking.
- **R-DSC-06** Home (C01): "Saveful Savers near you" = 3 nearest live offers; if none, a Savi recommendation.
  Explore Savers, Save Money tile and the Savers tab all open C02. Home cards open C06 directly.
- **R-DSC-07** Map (C05): pins for listings in view; selected pin in Savers blue, others eggplant; bottom card.

## 7. Purchase, checkout and payment  [C06A–C08C]  (brief §17)

- **R-ORD-01** One order = one site; multiple lines allowed if same site and collection windows overlap
  ("compatible"). Phase 1 UI buys one listing per checkout with a quantity; the API accepts `lines[]`.
- **R-ORD-02** Before payment show: quantity, final total (GST included), location, collection window, applicable
  dates, allergens, and cancellation/no-show terms; unchecked terms box "I agree to the purchase, collection and
  cancellation terms." Pay button disabled until ticked.
- **R-ORD-03** `fulfilmentType` stored on every order: `SELF_COLLECT` (I'm collecting), `NOMINATED_COLLECTOR`
  (Someone is collecting for me), `GIFT` (I'm gifting this food); `DELIVERY` reserved (rejected in Phase 1).
- **R-ORD-04** Purchase limits: if `market.purchaseLimitsEnabled` or `listing.maxPerCustomer` set, a consumer's
  total non-cancelled quantity of one listing ≤ limit (`SAVERS_PURCHASE_LIMIT`).
- **R-ORD-05** Checkout is idempotent: client sends `Idempotency-Key`; same key + same body returns the same
  order; different body → 409.
- **Payment flow** (Stripe, see ARCHITECTURE §5): create order (`PENDING_PAYMENT`) + reservation → PaymentIntent
  (amount = total, currency, customer, `automatic_payment_methods`, `setup_future_usage` only if "Save this card"
  ticked) → app confirms payment with the Stripe SDK custom flow (Apple Pay / Google Pay / card, C07.1) → webhook
  `payment_intent.succeeded` confirms → order `PAID` → `AWAITING_COLLECTION` (or `COLLECTION_NOT_OPEN` derived
  before window start).
- **R-ORD-06** Revalidate price & availability before creating the PaymentIntent; price shown = price charged.
- **R-ORD-07** **One charge only.** The PaymentIntent id is stored on the order; retries reuse it. Confirmation of
  an order happens **only** from the provider success signal (webhook, or server-side PaymentIntent retrieve
  on app return), never from the client's word.
- **R-ORD-08** Payment failed/cancelled → order `PAYMENT_FAILED`, reservation released, clear retry state.
- **R-ORD-09** Saved cards: managed by Stripe Customer per consumer; masked method shown on C07B ("Card ending
  4821", Change); remove in Account. Never store card data or CVV in Saveful (brief §17).
- **R-ORD-10** Receipt immediately after payment (in app + email via sv1): business name and **ABN**, GST included
  (`total × taxRate/(1+taxRate)` when the business is GST-registered, else "GST not applicable"), order details,
  amount paid, "Issued by Saveful on behalf of {business}" (brief §17 Receipts).
- **R-ORD-11** Order reference: `SV-` + 6 chars Crockford base32 (e.g. `SV-7K4D2Q`), unique. Staff lists show
  `#` + last 4 (`#4D2Q`). References are **not** redemption credentials (brief §10).

## 8. Orders, collection, cancellations, refunds, payouts

### 8.1 Order status model  (brief §19, §28; foundation #4)

Stored `status` (svforb `SaversOrderStatus`):

| Status | Meaning | Final? |
|---|---|---|
| `PENDING_PAYMENT` | Order + reservation created, awaiting provider | no |
| `PAYMENT_FAILED` | Payment failed/abandoned; stock released | yes |
| `PAID` | Payment succeeded (transient; immediately becomes AWAITING_COLLECTION) | no |
| `AWAITING_COLLECTION` | Paid; window not ended (UI derives "Collection not open" / "Ready to collect") | no |
| `COLLECTED` | Redeemed atomically | yes* |
| `NO_SHOW` | Window end + grace passed, not collected | yes* |
| `CANCELLED_BY_CONSUMER` | Cancelled within cutoff; full refund | yes |
| `CANCELLED_BY_BUSINESS` | Business cancelled / closed / unavailable; full refund | yes |
| `CANCELLED_BY_ADMIN` | Saveful cancelled (recall, safety, fraud) | yes |

\* Refund/issue sub-states are tracked separately: `refundState` NONE | PARTIAL | FULL, `issueState` NONE | OPEN |
RESOLVED, `payoutState` NOT_DUE | PENDING | PROCESSING | PAID | FAILED | ADJUSTED, `receiptAckState`
NOT_REQUIRED | PENDING | ACKNOWLEDGED, `giftState` (§8.6).

The **consumer status label** (C12, one per order) is derived in this order:
Issue reported (issueState=OPEN) → Refunded / Partially refunded → Cancelled → No-show → Collected →
Gift awaiting acceptance / Gift declined / Gift expired (gift orders before acceptance) → Gift accepted →
Ready to collect (now within window) → Collection not open.

The order model has a `module` column (`SAVERS` now, `SELL_MORE` later) and a per-module transition table
(`order-state-machine.ts`) so Sell More's longer process (offer → agreed → invoiced → dispatched → delivered →
confirmed, part deliveries, quantities accepted) is added as a new table, not new columns (foundation #4).

### 8.2 Collection and redemption  [C10, C11, B11, B13, B14, B15]  (brief §10, §10.1)

- **R-COL-01** C10 shows retailer, site, order reference, food, qty, paid status, window and live eligibility;
  a live clock ("Live 3:24:08 pm") proves it is not a screenshot; the **swipe is enabled only inside the window**
  (`collectionStart ≤ now ≤ collectionEnd + lateApproval`), otherwise shows the scheduled time.
- **R-COL-02** A single-use **six-digit collection code** per order (fallback only), shown on C10 under
  "Can't swipe? Give the shop this code". Stored **hashed** (HMAC-SHA256 with server pepper) with the plain code
  encrypted for display to authorised collectors only.
- **R-COL-03** Code verification (B13) is **scoped to the site**; 5 failed attempts per site per 10 minutes →
  15-minute lock (`SAVERS_CODE_LOCKED`); rejects invalid, expired, cancelled, refunded, wrong-site and
  already-collected (distinct error codes). **Verifying never redeems** (brief §10.1).
- **R-COL-04** B14 "Confirm Handover" (retailer fallback) redeems with method `RETAILER_CODE`; it sets
  `receiptAckState = PENDING` and prompts the collector to acknowledge receipt later (C11 / My Orders) without
  delaying payout.
- **R-COL-05** **Atomic redemption** (consumer swipe `CONSUMER_SWIPE` or `RETAILER_CODE`):
  `UPDATE saver_orders SET status='COLLECTED', collected_at=now(), redemption_method=…, redeemed_by=…
   WHERE id=$1 AND status='AWAITING_COLLECTION' AND <window+late check> RETURNING *` inside a transaction that
  also: invalidates all collection authorisations and the code, writes `OrderEvent(REDEEMED)` with actor, method,
  server timestamp, writes the outcome (SOLD_COLLECTED), and inserts outbox rows (`savers.order.collected`,
  payout job). Zero rows updated → return the order's **actual** current state (`SAVERS_ALREADY_COLLECTED`,
  `SAVERS_NOT_IN_WINDOW`, `SAVERS_ORDER_CANCELLED`…).
- **R-COL-06** Redemption by swipe requires a valid, non-revoked authorisation for the caller (purchaser,
  nominated collector, or gift recipient after acceptance). **Screenshots are never proof**; only server state.
- **R-COL-07** Lost response: clients re-fetch order status; the server is the truth. Swipe endpoint is
  idempotent per `(orderId, Idempotency-Key)`.
- **R-COL-08** Offline: if the consumer is offline, staff verify the code online (B13) and confirm (B14). If neither
  side is online, nothing is proof — retry or contact support (brief §10.1).
- **R-COL-09** First successful redemption blocks any further redemption by anyone (purchaser, nominee,
  recipient, retailer).
- **R-COL-10** B15 and C11 show a live, time-stamped success ("Collected at Today, 4:07 pm"). B15: "Your payment
  has been started." B11 shows "Just collected #B9F1 … Customer swiped at 1:12 pm" in real time.
- **R-COL-11** Retailers never see consumer names, emails or phones (brief §10). Orders show reference, food,
  qty, window, payment status, collection status only.

### 8.3 Collections views  [B11, B11.1, B12]
- B11: site + date selectors; "Just collected" strip; **Awaiting collection** grouped by collection window with
  orders (#ref, food × qty, Paid); links to Preparation Summary, After the window, and "Customer can't swipe?
  Enter code". Updates in real time (socket + 15 s polling fallback).
- B12: read-only preparation summary of **outstanding paid quantities** grouped by window then product. No Mark
  Ready, no progress bar, no names (brief §10).
- B11.1: after a window ends: orders inside the grace period (countdown "Grace period 18 min left") with **Allow
  late collection** (R-ORD-31), and **No-shows** with "Relist or donate N items" → B16.

### 8.4 Cancellations, no-shows, issues  (brief §23)
- **R-ORD-20** Consumer may cancel (C12.1) only if `now ≤ collectionStart − cancellationCutoffMinutes`
  (snapshot). Full refund to the original payment method; Saveful absorbs the fee. C12.1 shows eligibility and the
  exact cut-off time ("From 1 pm today this order can no longer be cancelled"). Optional reason.
- **R-ORD-21** After the cut-off: no cancellation; collect or no-show.
- **R-ORD-30** No-show: a delayed job at `collectionEnd + noShowGraceMinutes` (snapshot) sets `NO_SHOW` if still
  `AWAITING_COLLECTION` (atomic conditional update), invalidates authorisations/code, payment retained, standard
  split, payout initiated (eligible final outcome), notifies purchaser ("no-show") and business, prompts B16.
  A 5-minute sweep repairs missed jobs.
- **R-ORD-31** Retailer-approved late collection (B11.1 "Allow late collection") extends the redemption deadline
  for that order by up to 60 min, **only before** the no-show is final; audited.
- **R-ORD-32** No-shows are **not** collected food or food saved (brief §11, §20, §23).
- **R-ORD-33** Report an issue (C12.2): allowed from payment until `collectionEnd + issueReportWindowHours`;
  reasons: Food not as described · Missing items · Quality or food safety · Shop closed or couldn't find my order ·
  Something else; text; optional photo (S3 presigned). Creates `SupportIssue` (OPEN). Never shows the consumer's
  contact details to the business.
- **R-ORD-34** Issue handling: Saveful admin triages (platform admin "Refunds & issues"); may propose a refund
  (full/partial); business sees it in B24 ("Saveful suggests a 50% partial refund ($4.00)") and can **Accept
  refund** or **Send reply**; admin resolves (refund / no refund / business-caused flag). Outcome notified to the
  consumer ("problem report outcome").
- **R-ORD-35** Repeated no-shows / issues within `flagWindowDays` ≥ threshold → `ConsumerFlag` for admin review.
  No automatic ban.
- **R-ORD-36** Recall on Savers (brief §23): business flags a batch (`batchNumber`) from its listings → live
  listings with that batch are `REMOVED`, every purchaser of that batch is alerted (push + email via sv1),
  action recorded; Saveful admins can also trigger it.

### 8.5 Money: allocation, refunds, payouts  (brief §21, §22)
All amounts integer minor units. `gross` = amount charged. `fee` = **actual** provider processing fee for the
charge (Stripe balance transaction fee). Rates from the order snapshot.

```
net            = gross − fee
businessShare  = roundHalfUp(net × (10000 − commissionBps) / 10000)
savefulShare   = net − businessShare
donation       = donationEnabled ? roundHalfUp(savefulShare × donationShareBps / 10000) : 0
savefulKeeps   = savefulShare − donation
```
Example (brief): gross 1000, fee 50 → net 950, business 760, Saveful 190, donation 19, keeps 171.

- **R-PAY-01** Payout (transfer of `businessShare` to the connected account) is initiated **once** on an eligible
  final outcome: `COLLECTED` or `NO_SHOW`. Idempotency key `payout:{orderId}`; unique DB constraint on
  `(orderId, kind='PAYOUT')`. No weekly batch.
- **R-PAY-02** Refund before payout (cancellations, closures, unavailable): full refund to the consumer;
  allocation becomes 0; the processing fee is **absorbed by Saveful** unless business-caused (R-PAY-04).
- **R-PAY-03** Partial refund (after collection, via issue resolution): refund `R` to the consumer; recompute on
  `gross' = gross − R` with the original fee: `businessShare' = roundHalfUp((gross' − fee) × (1 − commission))`.
  If payout already sent, create a **transfer reversal** of `businessShare − businessShare'` (idempotent per
  refund id); record `PayoutAdjustment`. Donation recomputed on the new Saveful share.
- **R-PAY-04** Business-caused refund (closure, unavailable, "not as described" resolved against business):
  `fee × (R / gross)` is charged to the business as a `BusinessCharge` netted from the next payout(s); if not
  recovered within 30 days, charged to the business's saved payment method (foundation #7).
- **R-PAY-05** Chargebacks/disputes (`charge.dispute.created`): freeze any pending payout; if already paid,
  reverse the transfer when the dispute is lost; admin task created.
- **R-PAY-06** Payout status shown to businesses (B22/D02): Processing (transfer created) → Paid (included in a
  paid connected-account payout) / Failed (transfer or payout failed; retried safely; "payout failed" notification) /
  Refunded / Partially refunded / Adjusted.
- **R-PAY-07** Monthly statement per organisation of Savers commission and fees deducted (brief §21.2), and the
  information-only line "Saveful donated $X from its commission on your sales" (B22, D02).
- **R-PAY-08** Ledger: every money movement writes an immutable `LedgerEntry` (order, type, amount, currency,
  provider ref). Reconciliation job daily compares ledger with provider balance transactions; mismatches alert.

### 8.6 Nominated collectors and gifts  [C08B, C08C, C08C.1, C09, C09.1, C09.2]  (brief §17.1)
- **R-GFT-01** Nominated collection (C08B): purchaser creates a share link (`CollectionInvite`, token 32 bytes,
  stored hashed) shared via the native share sheet. Opening it in the Saveful app (sign-in/onboarding without
  payment) grants a collection authorisation. Food, My Kitchen, Make and savings **stay with the purchaser**.
  Purchaser can revoke access before collection; a new invite revokes the previous one.
- **R-GFT-02** Gift (C08C): after payment, purchaser enters recipient display name and optional message (≤150
  chars), then **Send gift** via native share. `giftState`: UNCLAIMED → ACCEPTED → (COLLECTED) | DECLINED |
  EXPIRED | CANCELLED | REASSIGNED. Never claim "delivered"; show "invitation ready/shared".
- **R-GFT-03** C09 (recipient): sender name, message, food, location/window, safety details, **"Already paid for"
  (no price)**, Claim gift / No thanks. Claim once; existing users sign in, new users onboard (no payment) and
  return to the invitation. C09.1 adds to the recipient's My Orders.
- **R-GFT-04** Expired / cancelled / already claimed / revoked links show "This gift is no longer available."
- **R-GFT-05** Decline (C09.2) notifies the purchaser, who can resend/reassign before the window closes;
  otherwise standard cancellation/no-show rules; refunds go to the purchaser.
- **R-GFT-06** Purchaser is reminded if unclaimed 60 min before the window opens and notified on accept, decline
  and collection.
- **R-GFT-07** Attribution: spending and savings once to the purchaser; food received (My Kitchen, Make,
  rating) to the gift recipient; the recipient is never counted as a purchaser or second transaction
  (brief §20, §25).
- **R-GFT-08** An eligible existing order may be switched to nominated/gift before collection (revoking previous
  access).

### 8.7 After collection  [C11, C13, C14]  (brief §18, §19, §20)
- **R-PST-01** On `savers.order.collected` (swipe) or receipt acknowledgement (after retailer fallback), sv1:
  celebrates the saving; for INGREDIENT food with a recognised ingredient, auto-adds to the **food recipient's**
  My Kitchen (source `savers`, idempotency `savers:{orderId}:{lineId}`), quantity, weight where known, date
  acquired = collection date, use-by/best-before, storage category; for MIXED/unknown bags prompts "What was in
  your bag? Add to My Kitchen"; READY_TO_EAT → celebration only. Never adds to both accounts; never duplicates.
- **R-PST-02** Five-fork rating (1–5), optional, unselected by default, accessible labels; one per collected
  listing line per recipient; editable; not required for anything; nominated collectors are **not** invited.
  Separate from Report an issue. Public display TBC → aggregates only, internal.
- **R-PST-03** Savings: record once on server-confirmed collection: `retailValue` (min retail value for bags,
  normal price for items) × qty, `paid`, `saved = retailValue − paid`; adjust on refunds; no-shows never count.
  Show expected savings before collection, realised after. C13 combines Savers and existing household savings
  without double counting.
- **R-PST-04** Make suggestions on C11/C14 use purchased ingredients + existing kitchen inventory.

## 9. Notifications  (brief §10, §16)

**Business** (svforb push to the business app via existing NotificationService, + email; each type opt-in per
channel push/email/both in business notification preferences):
`SAVERS_NEW_ORDER`, `SAVERS_ORDER_CANCELLED`, `SAVERS_WINDOW_STARTING` (15 min before), `SAVERS_NO_SHOW`,
`SAVERS_ISSUE_RAISED`, `SAVERS_PAYOUT_FAILED`, `SAVERS_LISTING_EXPIRING`, `SAVERS_VERIFICATION_CHANGED`,
`SAVERS_RECURRING_CONFIRM`.

**Consumer — order notifications** (sv1 push, sent regardless of marketing preferences): order confirmed,
collection opening soon (15 min before), store closed and order refunded, no-show, refund processed, problem
report outcome, gift accepted / declined / collected, gift unclaimed reminder, recall alert.

**Consumer — discovery notifications** (opt-in marketing; brief §16): nearby listing, time of day (lunch
11:00–13:30, dinner 16:30–19:00 local), favourite shop new listing, saved categories, back in stock / regular
availability, new retailer nearby. Controls: on/off, radius, categories, times, frequency (max per day, default
2), pause. Suppress repeats for the same unchanged offer. Deep link rechecks availability.

## 10. Remaining food, Connect and Make Food Count  [B16, B23]  (brief §11, §12)

### 10.1 Remaining food (B16)
When a listing ends (or after no-shows) with remaining eligible quantity: **List again on Savers** (new listing
prefilled; new price, dates, collection; fresh declaration), **Donate now** (Connect), **No Longer Available**
(close; optional outcome reason). Banner: "Only relist or donate food that is safe to eat and not set aside for a
paid order." Remaining = `quantityTotal − sold(non-cancelled) − withdrawn` + no-show quantities **only after**
the retailer confirms physical availability (brief §11).

### 10.2 Donate now → Saveful Connect
- **R-CON-01** Creates a Saveful Connect `FoodListing` through the existing `FoodListingService.createListing`
  (same validations, CONNECT module gate) prefilled with food name, category, quantity, weight (kg = qty ×
  product.netWeightKg when known, else retailer enters weight), allergens, storage, pickup = site, photos.
  Retailer confirms actual food, quantity/weight, collection and **fresh food-safety** before submit.
- **R-CON-02** `SaversConnectLink(listingId → foodListingId)` records the handoff; purchased food can never be
  donated (only remaining). Outcome recorded when the Connect claim is **COLLECTED** (completed donations only,
  brief §13.3).
- **R-CON-03** B23 lists completed donations sourced from Savers: recipient (charity), food type, qty/weight,
  collection date; totals; "View Saveful Connect Insights".

### 10.3 Make Food Count (foundation #6)
- **R-MFC-01** A `FoodOutcome` ledger records each unit/kg of Savers food once by final pathway:
  `SOLD_TO_CONSUMER` (collected), `SOLD_TO_BUSINESS` (Sell More, later), `DONATED` (Connect collected),
  `NO_SHOW` (commercial only, not food saved), `WITHDRAWN_TO_RETAIL`, `DISCARDED`, `OTHER_UNCONFIRMED`,
  with `weightKg`, `weightBasis` (MEASURED | ESTIMATED | UNKNOWN), `units`.
- **R-MFC-02** Relisting moves food between listings without double counting (outcomes attach to the root).
- **R-MFC-03** MFC subscribers see Savers outcomes in their MFC reports (read via the outcome ledger, filtered by
  their sites); "sold" is not food loss.

## 11. Modules, pricing and billing  [D06, D07]  (brief §4.2, §21.1, §21.2; foundations #1, #2, #7)

- **R-MOD-01** Module registry table (`ProductModuleDef`): `MFC`, `CONNECT`, `SAVERS`, `SELL_MORE` with
  `scope` (SITE for MFC/CONNECT/SAVERS; ORG for SELL_MORE), `billingKind`. New modules are rows, not code.
- **R-MOD-02** Switches: `OrgModule(orgId, module, enabled)` and `SiteModule(siteId, module, enabled)`. A module is
  effective at a site when the org switch is on **and** the site switch is not off (and, for MFC/CONNECT, the
  plan entitles it — existing plan logic stays the source of truth for self-serve plans).
- **R-MOD-03** Only PLATFORM_ADMIN (all orgs) and enterprise SUPER_ADMIN (own org) may switch modules; every change
  is audited (`AuditArea.MODULES`) with who/when/before/after (brief §21.2).
- **R-MOD-04** Switching SAVERS off for a site hides its listings immediately (listings → PAUSED with reason
  `MODULE_OFF`); paid orders must still be collected or are cancelled+refunded by the business.
- **R-MOD-05** Monthly fee preview (D06/D07): per site, MFC+CONNECT on = combined price, else sum; SAVERS = 0 +
  commission; SELL_MORE = org-level fee. Under plan billing the preview is information only.
- **R-MOD-06** Module billing (client, Dec 2026): opt-in only, existing plans stay until the org chooses; charged
  monthly **in advance**; one invoice per org covering every site; each site may carry a Saveful-set billing code
  shown on its lines. Turning a paid module **on** mid-month gives access at once and charges the rest of the month at
  once (prorated, as plan upgrades work today). Turning it **off** mid-month: no refund, it stays on until the end of
  the paid month.
- **R-MOD-07** Failed module/plan payment: notify the org's admins (email + in-app) to check their card details;
  access rules for `PAST_DUE` stay as today.
  Enterprise prices per module/combined and Savers commission override are set per org (D06), effective-dated.
- **R-FEE-01** Fee engine: `FeeSchedule(module, market, feeType, basis, calc FLAT_BPS | TIERED_MARGINAL, tiers[],
  effectiveFrom, reason)`, `OrgFeeOverride(orgId, …)`. A pure function `computeFee(schedule, base)` is used by
  Savers commission now and Sell More later; tiered brackets are applied like tax brackets.
- **R-FEE-02** Saved business payment method (foundation #7): businesses can save a card/direct debit (Stripe
  SetupIntent on the existing org Stripe customer) used for business-caused fee recovery now and Sell More
  commission later.

## 12. Insights and reporting  [B17–B23, D01–D04]  (brief §13, §24.1, §25)

**Definitions used everywhere (app, web, admin, CSV) — R-RPT-xx:**
- **R-RPT-01 Listed units** = Σ `quantityTotal` of root listings in the cohort (relists not double counted).
  Cohort = listings whose `collectionStart` (site local date) is in the period.
- **R-RPT-02 Sold units** = Σ quantity of order lines on PAID-or-later orders, excluding fully refunded and
  consumer/business/admin-cancelled orders. **Sold ≠ collected.**
- **R-RPT-03 Collected units** = lines of `COLLECTED` orders. **Collection rate** = collected orders /
  (collected + no-show) orders. Cancellations shown separately.
- **R-RPT-04 Sell-through** = sold / listed for the same cohort.
- **R-RPT-05 Gross sales** = Σ gross of sold orders − refunds. **Retail value sold** = Σ reference value × qty.
- **R-RPT-06 Net earnings** = Σ businessShare after adjustments, for orders whose final outcome is in the period.
- **R-RPT-07 Unique buyers** = distinct purchaser `consumerRef` with a sold order at the business in the period.
  **First-time vs repeat**: classify each buyer by whether they had a prior **completed** (collected) Savers
  order at that business **before their first qualifying order in the period** (mutually exclusive). Gift
  recipients are not buyers.
- **R-RPT-08 Food saved (kg)** = Σ weight of collected lines with known weight (+ donated after, shown
  separately). Measured vs estimated flagged. No-shows excluded.
- **R-RPT-09** Day-of-week / collection-window views use the same cohort and totals as the summary.
- **R-RPT-10** All customer insights are aggregates; no PII. Minimum cohort 5 for any breakdown shown on web
  exports of customer data.
- **R-RPT-11** Dates are bucketed in the **site's** timezone; consolidated views use the org's primary timezone.
- **R-RPT-12 "Savers to Saveful" (D04, computed in saveful-india-web from sv1 Mongo + svforb `purchasers`):**
  *New app sign-ups from Savers* = purchasers (or gift/nominee recipients) whose sv1 account was created ≤ 7 days
  before their first Savers order/invite acceptance; *Added to My Kitchen* = % of purchasers in the period with ≥ 1
  `user_inventory` item `source: 'savers'`; *Cooked with Make* = % of purchasers with a cooked-recipe event within
  14 days after a collected Savers order; *Businesses also donating* and *Trialling Make Food Count* come from
  svforb `…/businesses`. Platform timezone for D04 buckets = `Australia/Melbourne` unless a market filter is set
  (then that market's timezone).
- **R-RPT-13 Capture from launch (brief §25), even before a screen shows it.** sv1 stores consumer funnel events in
  `savers_funnel_events` (`userId`, `type`: `SAVERS_TAB_OPENED` | `DISCOVER_VIEWED` | `LISTING_VIEWED` |
  `CHECKOUT_STARTED` | `ORDER_PAID` | `NOTIFICATION_OPENED`, `listingId?`, `notificationType?`, `source`
  (`TAB|HOME|NOTIFICATION|LINK|FAVOURITE`), `at`; TTL 400 days) plus daily rollups `savers_funnel_daily`.
  Derived: Savers visitors = distinct users with any event; discovery-to-purchase = ORDER_PAID ÷ DISCOVER_VIEWED
  users; notification conversion = ORDER_PAID within 24 h of NOTIFICATION_OPENED ÷ opens. Retailer retention and
  listing frequency come from svforb `…/businesses`.
- **R-RPT-14 Reporting by enterprise structure (brief §13.4 "departments").** The client's departments are the
  enterprise **Groups, Clusters and Territories** that already exist (set up by Saveful or the enterprise admin;
  no new set-up screen). Every Savers report for an enterprise org can be filtered by `groupId`, `clusterId` or
  `territoryId`. Listings and orders store the site's group/cluster/territory **at creation** (`snapshot*Id`, as
  Connect and MFC records already do), so moving a site later never changes past reports.

Screens: B17 overview (sales generated, retail value sold, 6 tappable rows) · B18 Sales activity (listed, sold,
% sold; By day / By collection window) · B19 Bags vs Items · B20 Top sellers (Bags/Items toggle) · B21 Customer
insights · B22 Payments (net earnings, donation note, history with tap-to-expand breakdown, statuses, Export
CSV) · B23 Food donated · D01–D03 desktop (§ CONTRACT B.8) · D04 Saveful admin analytics (§ CONTRACT D).

## 13. Admin  [D04, D05, platform admin]  (brief §24)
Platform admin (Saveful-enterPrise `/admin`, svforb backend), "Saveful Savers" menu with tabs: **Marketplace**
(KPIs), **Businesses** (activation/verification queue, suspend/unsuspend), **Listings** (search, remove with
reason), **Orders** (search by reference, timeline, cancel, refund), **Refunds & issues** (triage, propose,
resolve, flags), **Commercial settings** (D05), **Market settings** (timers, limits, wording, allergen list,
categories, standard images). Every write needs a reason and goes to the Platform Audit Log. Personal data is
restricted: admins see `consumerRef` and an sv1 lookup link, not consumer PII, in svforb screens.

## 14. Privacy and security  (brief §16, §27)
- **R-SEC-01** svforb stores no consumer email/phone/address. `Consumer` row = `consumerRef`, `displayName`
  (first name for gifts), Stripe customer id, flags.
- **R-SEC-02** Account deletion: sv1 calls svforb `POST /internal/savers/consumers/anonymise` (consumer from
  `X-Saveful-Consumer`, CONTRACT C.9); orders and
  payment records are kept for tax retention (7 years AU) with personal fields nulled (brief §16).
- **R-SEC-03** Service-to-service calls are HMAC-signed with timestamp + nonce (ARCHITECTURE §4). Webhooks from
  Stripe are signature-verified with raw body.
- **R-SEC-04** Location consent and marketing consent are explicit, separately changeable (sv1).
- **R-SEC-05** Fix before launch (found in exploration): svforb `POST /auth/register/platform-admin` is
  unauthenticated; socket gateway has no auth; several geo endpoints unauthenticated. See svforb milestone S0.

## 15. Open decisions (build defaults now; change by setting)
| # | Decision | Build default |
|---|---|---|
| D1 | Minimum discount | Off (null). Setting per market. |
| D2 | Minimum transaction value | Off (null). |
| D3 | Payout account per organisation or per site | Per **organisation**; `payoutAccountId` nullable on Site reserved for later. |
| D4 | Nominated collector without the app | Not supported; collector installs the app (onboarding without payment). |
| D5 | Public display of ratings | Not shown publicly; aggregates for business insights only. |
| D6 | Other markets' prices/recipients | Market rows exist as DRAFT. |
| D7 | Final support policy | Saveful-led issues as R-ORD-33/34; resolution SLA a setting. |
| D8 | Background geolocation | Not used. Saved locations + last foreground location only (consented). |
| D9 | Where Tips (Hack tab) goes when Savers takes its tab slot (design: Feed · Make · Savers · Track · Nutrition) | As C01 shows: Hack stack moves to the root stack (not a tab), opened from the full-width **TIPS** row on the Feed home (C01). `/hacks` deep links keep working. Only when the `savers` redesign flag is on. |
| D10 | Order reference format (design mocks show `SF-74291` and `SV-48213`) | `SV-` + 6 Crockford base32 chars (CONTRACT); short ref `#XXXX` for staff screens. |
| D11 | Several listings from one shop in one checkout (brief §17 "combine compatible items") | API accepts several lines (R-ORD-01 validates same site + compatible windows); Phase 1 app UI buys **one listing per checkout**. Needs confirmation. |
| D12 | Module billing (brief §21.2: charge per site/module, one monthly tax invoice) | **Answered by client (Dec 2026)** → R-MOD-06/07, svforb S16. Mid-month upgrades prorated like today's plan upgrades (confirm if they meant a full month). |
| D13 | Verified consumer for checkout (sv1 has no verified flag) | An account created through sv1's existing email OTP sign-up counts as verified email; `X-Saveful-Consumer-Name` = first word of `User.name`. |
| D14 | Admin "marketplace communications" area and "Departments" in multi-site reporting (brief §24, §13.4) | Departments **answered**: they are the existing enterprise Groups / Clusters / Territories, set up by Saveful or the enterprise admin → R-RPT-14 (S5, S7, S12, PB1, PF1). Communications: client will send messages and write a series; **who receives them and by which channel is still open** (CLIENT_QUESTIONS Q6). |

