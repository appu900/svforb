# Sell More: SPEC (v1.0, 25 Dec 2026)

Source: the client's PDF, pages 5, 12, 14, 15, 33 and 34–51, and the screens M01–M17B and D06–D11. Rules marked
**[default]** are our choice where the client has not decided; each is in `CLIENT_QUESTIONS.md` or is a safeguard we
added. Names, amounts and dates in the designs are examples.

Rule ids (`R-SM-…`) are quoted in code comments and test names.

## 1. Words

| Word | Meaning |
|---|---|
| Seller / buyer | An organisation. The same organisation can be both, never in the same deal |
| Product | The shared product record from Savers (`Product`, kind `ITEM`) |
| Stock lot | One batch of one product at one site: quantity, batch number, date, condition |
| Unit | One single product. Every quantity is stored in units |
| Format | How stock is sold: `UNIT`, `CARTON`, `PALLET`, `WHOLE_LOT` |
| Request | A Buy Now waiting for the seller to confirm |
| Offer | A proposed price, with counter-offers |
| Hold | Units set aside for an open request, offer or order |
| Goods value | Price of the goods, without GST and freight |
| Accepted | What the buyer says arrived in good order. Commission uses only this |
| NFHC | Not for human consumption |

## 2. Who can do what

| | Head office (ORG_ADMIN, SUPER_ADMIN) | SITE_ADMIN | STAFF | ENTERPRISE_ADMIN | Saveful admin |
|---|---|---|---|---|---|
| Set up, accept terms, save card | ✅ | ❌ | ❌ | view | support |
| Give people sell or buy permission | ✅ | ❌ | ❌ | view | ❌ |
| Sell: lots, listings, offers, orders, recall | ✅ any site | `canSell`, own site | `canSell`, own site, no recall | view | moderate |
| Buy: request, offer, confirm delivery | ✅ any site | `canBuy`, own site | `canBuy`, own site | view | ❌ |
| Fees and invoices | ✅ | ❌ | ❌ | view | ✅ |
| Reports | ✅ | own site | ❌ | view | ✅ |

- **R-SM-PER-01** `canSell` and `canBuy` already exist on the membership row, default off. Head office always has both.
- **R-SM-PER-02** Another organisation's record, or a site out of reach, is **404**. View-only roles get 403
  `SELL_MORE_VIEW_ONLY` on writes.
- **R-SM-PER-03** Allowed organisations: `BUSINESS_SINGLE`, `BUSINESS_MULTI`, `FARMER_PRODUCER` (growers appear as
  sellers in the design). Charities and drivers: 404. `FARMER_CONSUMER`: 404 until NFHC buying is approved (Q6).

## 3. Setting up and approval  (no design; D11 "Businesses awaiting approval")

Steps: business details (name, ABN, contact) · what you do (seller and/or buyer, business type) · food business
registration (sellers) · saved card (sellers) · terms.

- **R-SM-VER-01** Status: `NONE → PENDING → APPROVED | REJECTED`; `REJECTED → PENDING` after changes;
  `APPROVED ↔ SUSPENDED`. The existing `sellMoreStatus` keeps the overall state; reviewer, reason and time are stored.
- **R-SM-VER-02** **[default Q1]** A Saveful admin approves each business, seller or buyer. Rejecting and suspending
  need a reason, which the business sees.
- **R-SM-VER-03** Browsing the marketplace needs `APPROVED`. While pending, screens explain the wait. Nothing is locked
  without saying why.
- **R-SM-VER-04** **[default Q2]** Selling needs the Sell More module on. Buying needs approval only.
- **R-SM-VER-05** Publishing also needs: ABN valid, food registration for the site's state, a saved card (unless the
  organisation is invoiced monthly), current terms accepted, market live, no overdue fees (R-SM-FEE-08).
- **R-SM-VER-06** Suspending pauses the seller's listings, closes its open requests and offers and frees the stock.
  Confirmed orders carry on. A suspended buyer's open requests and offers are withdrawn.
- **R-SM-VER-07** Business type (`SellMoreBusinessType`): `GROWER`, `MANUFACTURER`, `WHOLESALER`, `DISTRIBUTOR`,
  `RETAILER`, `FOOD_SERVICE`, `BIOENERGY`, `FOOD_RECOVERY`, `OTHER`. `VenueType` is not changed.
- **R-SM-VER-08** Changing the ABN or legal name after approval puts the business back to `PENDING`; open orders continue.

## 4. Inventory  (M02, M03, B04C)

- **R-SM-INV-01** Everything is stored in units. Cartons = units ÷ `unitsPerCarton`; pallets = cartons ÷
  `cartonsPerPallet`. The lot copies both numbers from the product when it is created, so editing the product later
  never changes existing lots. 20 pallets × 40 × 12 = 800 cartons = 9,600 units; at 1 kg each, 9,600 kg.
- **R-SM-INV-02** A lot can hold a part carton or pallet. Display largest first: "3 pallets, 4 cartons".
- **R-SM-INV-03** Required on a lot: product, site, quantity, batch number, date (or "no date"), condition, reason for
  surplus. Optional: location text ("Bay 4"), documents, note.
- **R-SM-INV-04** Date type `USE_BY`, `BEST_BEFORE` or `NOT_APPLICABLE`. Fresh produce has no date in the design
  ("Ripen 5–7 days"), so `NOT_APPLICABLE` needs a short condition note.
- **R-SM-INV-05** Batch number is unique per product and site. Spaces and letter case are ignored when comparing, so a
  recall never misses a batch.
- **R-SM-INV-06** Lot balance, enforced by a database CHECK: `listed + sold + movedOut ≤ total`, none negative.
  A quantity can't be lowered below what is listed or sold.
- **R-SM-INV-07** **One stock balance (B04C).** Listing a lot creates a `StockAllocation` with pathway `SELL_MORE`.
  **Never create a `StockBalance` row from a lot.** Today a product without that row has no Savers limit; creating one
  would make normal Savers listings fail as out of stock. With no balance row, B04C stock = units left in lots plus
  units listed elsewhere. If a row exists, adding a lot raises it by the lot's units, in the same transaction.
- **R-SM-INV-08** Lock order everywhere: stock balance → lot → listing → offer/order. Several rows of a kind: id order.
- **R-SM-INV-09** Documents: PDF, JPEG, PNG; at most 10 MB each, 10 per lot. Stored privately and opened with a
  15-minute link after an access check. The server checks the real file type and size before saving it.

## 5. Listings  (M04–M08)

- **R-SM-LST-01** Status:
```
DRAFT → SCHEDULED → LIVE ⇄ PAUSED
LIVE / PAUSED → SOLD_OUT → LIVE (stock comes back before the end date)
                 (shown as "Reserved" while an open offer or request holds stock)
SCHEDULED / LIVE / PAUSED / SOLD_OUT → ENDED (end date, or the seller ends it)
any except DRAFT / ENDED → REMOVED (recall or Saveful admin)
```
  Tabs: Live = live, scheduled, paused, sold out · Drafts · Ended = ended, removed.
- **R-SM-LST-02** A draft is saved after each step and can be continued on another device.
- **R-SM-LST-03** Balance, enforced by a database CHECK: `held + sold + withdrawn ≤ total`; available is the rest.
- **R-SM-LST-04** Each format switched on has a price per format, a minimum, and optionally "multiples of" (cartons and
  units only). The whole lot has one price and always means everything listed. At least one format is needed. Carton and
  pallet are offered only if the lot has those numbers.
- **R-SM-LST-05** **Whole-lot price.** It is valid only while nothing is sold or held. After a part sale it is withdrawn
  automatically and the listing shows **Price needed** until the seller confirms a new price for what is left, or turns
  the whole lot off. Other formats stay on sale. Holds that end without a sale bring the old price back only if nothing
  was sold.
- **R-SM-LST-06** Minimum order value: at least the platform minimum (AU $250, a setting); the seller can go higher.
  Checked at publish (every format's minimum must be reachable) and on every request and offer.
- **R-SM-LST-07** **Saving shown** = 1 − price ÷ comparison price, whole percent rounded down, using the same format.
  Needs the "genuine price" tick. Above the limit (70%, a setting) the listing can be published but the saving is not
  shown, and the seller is told.
- **R-SM-LST-08** Buyers can: `BUY_NOW`, `OFFER`, `QUESTION`; at least one of the first two.
- **R-SM-LST-09** Delivery: one or more of `BUYER_COLLECTS`, `THIRD_PARTY_FREIGHT`, `SELLER_DELIVERS`. Freight paid by
  `BUYER`, `SELLER` or `AGREE_PER_ORDER`.
- **R-SM-LST-10** Dates: from ≤ until, until not in the past, at most 180 days. **The best-before or use-by date must be
  after the until date** (M07 check).
- **R-SM-LST-11** Who can buy: everywhere in the market, or chosen states. Matched on the state of the buyer's chosen
  site, on the server.
- **R-SM-LST-12** Resale limits: `NOT_FOR_RETAIL`, `FOOD_SERVICE_ONLY`. The buyer must accept them on every request and
  offer; the acceptance is stored on the order.
- **R-SM-LST-13** Publish runs the five M07 checks on the server and returns each as pass or fail with its reason. The
  tick stores user, time, terms version and the commission shown.
- **R-SM-LST-14** After publishing, the seller can change prices, minimums, dates, delivery, regions and the description,
  and lower the quantity to what is held and sold. Product, lot and food type are fixed. **Open requests, offers and
  orders keep the terms they were made with.** Edits send `version`; a stale one is refused.
- **R-SM-LST-15** At the end date the listing ends, open requests and offers expire, and confirmed orders continue.
- **R-SM-LST-16** NFHC is a choice in M04 but stays switched off by a market setting until legal confirms (Q6). When on,
  such listings appear only to eligible buyer types in allowed states, everywhere including direct links.
- **R-SM-LST-17** "You keep about" = price − commission at the seller's current rate, calculated by the server
  ($12.00 → $10.80). With tiers, use the listing's smallest order.

## 6. Marketplace  (M11, M12, D10)

- **R-SM-MKT-01** Shown only: live, stock available, seller approved and not suspended, market live, buyer's state
  allowed. **Your own listings never appear and can't be bought.**
- **R-SM-MKT-02** Distance is from the buyer's chosen site to the stock's site, in whole kilometres.
- **R-SM-MKT-03** Filters: text (product name, brand, category), category, distance, state, format, storage, delivery.
  Sort: nearest (default), lowest price per kg, newest, ending soonest. Counts beside filters come from the server.
- **R-SM-MKT-04** **Hidden seller.** When the seller hides its name, a buyer sees only a description such as "Victorian
  dairy manufacturer" (state, category, business type), the suburb and the distance, until an order between the two is
  confirmed. Before that no response, push, email, message, link, file name or error may contain the seller's name, id,
  site name, address, map position, contact, SKU, batch number or document. Documents show only their type, with
  "Available after the order is confirmed".
  The suburb is left out when the address could show more than a suburb. While hidden, the product photo must be in
  Saveful's own storage.
- **R-SM-MKT-05** After confirmation only that buyer sees the name, for that order. The listing stays hidden to others.
- **R-SM-MKT-06** Saved searches: up to 20 per user, with an optional alert at most once a day per search.
- **R-SM-MKT-07** "This saving looks wrong?": one flag per buyer organisation and listing. It goes to a Saveful admin,
  who can hide the saving or keep it. It never hides automatically.

## 7. Buying  (M09, M12–M14)

- **R-SM-BUY-01** Buy Now creates an order in `REQUESTED` and holds the stock. The seller has 24 hours (setting), or
  until the listing ends if sooner. No answer → `EXPIRED`, stock freed, both told.
- **R-SM-BUY-02** The server works out the price from the listing. The buyer sends the total it saw; if different →
  409 `SELL_MORE_PRICE_CHANGED` with the new numbers, nothing created. For a whole lot it also sends the size it saw
  (`expectedUnits`), for an offer too; another size now → the same code with `details.lot`.
- **R-SM-BUY-03** An offer is a price per format unit (or for the whole lot). It holds the stock and expires after 24
  hours or at the listing's end, whichever is first.
- **R-SM-BUY-04** Turns: the buyer opens (buyer round 1); each side may send at most 3 prices. After a side has used its
  third, the other can only accept or decline. Each price restarts the 24 hours. Only the side whose turn it is can
  accept, counter or decline; the buyer can withdraw at any time.
- **R-SM-BUY-05** An offer must be above $0, below the asking price and meet the minimum order value. A counter must be
  between the other side's last price and your own last price (or the asking price).
- **R-SM-BUY-06** Accepting creates an order in `CONFIRMED` at the agreed price, in one transaction, and links the offer.
- **R-SM-BUY-07** One open offer per buyer organisation and listing. **[safeguard]** At most 20 open requests and offers
  per buyer organisation (setting), so nobody can lock up the marketplace.
- **R-SM-BUY-08** Two buyers and the last pallet: one wins, the other gets 409 `SELL_MORE_INSUFFICIENT_STOCK` with what
  is left.
- **R-SM-BUY-09** A whole-lot request or offer needs every listed unit to be free, and blocks other buying until it ends.
- **R-SM-BUY-10** Questions open a conversation per buyer organisation and listing. Orders have their own conversation.
  1–1,000 characters, text only; people see the business (or its hidden description) and the person's role.
- **R-SM-BUY-11** **[default Q10]** Before an order is confirmed, messages, offer notes and descriptions that contain a
  phone number, email or web address are refused with a clear reason. This protects hidden names and the commission.
- **R-SM-BUY-12** Deadlines are checked at the moment of the action, not only by the timer. A late accept is always 409
  `SELL_MORE_EXPIRED`, even if the timer has not run yet.

## 8. Orders and delivery  (M10, M14, M15)

- **R-SM-ORD-01** Status:

| Status | Shown as | Next |
|---|---|---|
| `REQUESTED` | Awaiting seller | `CONFIRMED`, `DECLINED`, `EXPIRED`, `CANCELLED` |
| `CONFIRMED` | Confirmed | `INVOICED`, `DISPATCHED`, `DELIVERED`, `CANCELLED` |
| `INVOICED` | Invoiced | `DISPATCHED`, `DELIVERED`, `CANCELLED` |
| `DISPATCHED` | On its way | `DELIVERED` |
| `DELIVERED` | Delivered | `COMPLETED`, `REJECTED` |
| `COMPLETED` | Completed, or Part delivery | final |
| `REJECTED` | Rejected | final |
| `DECLINED`, `EXPIRED`, `CANCELLED` | same words | final |

- **R-SM-ORD-02** Reference `SM-` plus a number from a database sequence starting at 1001. It is never proof of access.
- **R-SM-ORD-03** On creation the order copies price, format, quantities, packaging, weight, batch, dates, delivery,
  freight, resale limits, commission rule, GST rate and time zones. Later changes never touch it.
- **R-SM-ORD-04** Invoice: number, payment terms and a file (PDF or photo). It can be added or replaced until the order
  is final. **[default]** It is not required before delivery, so a missing invoice never blocks a deal. If delivery is
  marked first, adding the invoice later does not move the status back.
- **R-SM-ORD-05** Collected by the buyer: **Mark as collected** → `DELIVERED`. Freight or seller delivery: **Mark as
  dispatched** (carrier and tracking optional) → **Mark as delivered**.
- **R-SM-ORD-06** **[safeguard]** The buyer can also confirm receipt from `CONFIRMED`, `INVOICED` or `DISPATCHED`, so a
  seller can't avoid commission by never marking delivery (the order passes through `DELIVERED` in the same
  transaction). Orders 7 days past the agreed date with no update remind
  both sides; after 14 days they appear in the Saveful admin checks.
- **R-SM-ORD-07** Cancelling: the buyer can cancel a request at any time before the seller answers. After confirmation
  either side can cancel with a reason, until dispatch or collection. No commission. Repeated cancellations show in admin.
- **R-SM-ORD-08** Confirm delivery (M15): the buyer enters how many arrived in good order, in cartons (or units if there
  are no cartons). Fewer than ordered needs a reason: `SHORT`, `DAMAGED`, `QUALITY`, `WRONG_PRODUCT`; details and up to
  5 photos are optional. → `COMPLETED`. Accepting 0 is a rejection.
- **R-SM-ORD-09** Reject delivery needs a reason and a second confirmation → `REJECTED`, no commission.
- **R-SM-ORD-10** Accepted value = round half up (goods value × accepted units ÷ ordered units).
- **R-SM-ORD-11** **Automatic confirmation.** With no answer, everything is accepted at 00:00 after the 5th business day
  following delivery, in the buyer's site time zone. Delivered Sat 12 Dec → business days 14–18 → confirmed at the start
  of 19 Dec, as in the design. Business days are Monday to Friday without national holidays (a list in market settings)
  **[default Q5]**. Reminders on business days 1, 3 and 5.
- **R-SM-ORD-12** Once confirmed the sale is final. Credits are between the two businesses.
- **R-SM-ORD-13** Units not accepted or rejected go to "returned, to check". The seller says how many came back (they
  return to the lot) and what happened to the rest (R-SM-LEFT-05). They are never put back on sale automatically.
- **R-SM-ORD-14** All status changes go through one transition function with a row lock, and write an event with who, when
  and what. Repeating a finished action returns the current order, not an error.

## 9. Fees  (PDF p36, D08, D09)

- **R-SM-FEE-01** One source: `FeeSchedule` per market and `OrgFeeOverride` per organisation, for `COMMISSION`,
  `MONTHLY` and `ONBOARDING`. `SellMoreAgreement` rows are copied into overrides; `ModulePrice.SELL_MORE` is no longer
  billed. If there is no active rate, publishing is refused. **Never fall back to the Savers rate.**
- **R-SM-FEE-02** Commission = rate on the accepted value, without GST and freight, no cap. Flat 10% at launch; tiers
  work like tax brackets, per order. $8,000 → $800 flat, or $725 with 10% / 7.5% / 5% at $5,000 and $20,000.
- **R-SM-FEE-03** The order keeps the commission rule in force when it was created.
- **R-SM-FEE-04** Charged when the order is `COMPLETED`, to the seller's saved card, once per order. Zero commission
  makes no charge. Commission is due even if the buyer is slow to pay the seller (PDF scenario 4).
- **R-SM-FEE-05** Month-end top-up = max(0, monthly fee − commission on orders completed that month). Month = the seller's
  calendar month in its time zone. Commission counts even if its charge failed, so nobody pays twice.
  One $600 sale: $60 + $39. No sales: $99. $2,400: $240, no top-up.
  A month in which the module was off (or the business suspended) from start to end has no fee. It is closed at $0, so
  switching on again later never bills it.
- **R-SM-FEE-06** **[default Q3]** The monthly fee starts on the 1st after seller approval, plus any free months. It stops
  after the month in which the module is switched off. No part months. Buyers never pay.
- **R-SM-FEE-07** One charge per order and one top-up per seller and month, guaranteed by unique database keys **and**
  Stripe idempotency keys. A job that runs twice changes nothing.
- **R-SM-FEE-08** Failed charge: try again after 1, 3 and 7 days. After the last failure new listings are blocked and live
  ones are paused until paid; orders continue. "Pay now" retries at once, and a newly saved card triggers a retry.
- **R-SM-FEE-09** Enterprise can be invoiced monthly instead: commission and top-up on one invoice.
- **R-SM-FEE-10** **[default Q4]** Amounts are shown without GST. GST (market rate) is added on the charge and shown on a
  tax invoice with Saveful's ABN.
- **R-SM-FEE-11** Sell More charges have their own table. **Never use `BusinessCharge`**: it takes money out of Savers
  payouts.
- **R-SM-FEE-12** Only a Saveful admin can waive or credit a fee, with a reason, up to the amount charged.
- **R-SM-FEE-13** Settings changes need a date and a reason, never change existing orders, and are in the audit log.
  Commission changes apply to new orders; monthly fee changes from the next month.

## 10. Leftover stock  (M16)

- **R-SM-LEFT-01** Left over = listed − sold − held − withdrawn, plus returns the seller has confirmed. It can be handled
  only after the listing has ended. Open orders are shown but not included.
- **R-SM-LEFT-02** **Sell Again:** a new draft with the same details; the seller can change price, minimum, formats or
  split the lot, and must tick the declaration again.
- **R-SM-LEFT-03** **Savers:** cartons or single products only, collected from one of the seller's sites. Needs Savers on
  for the site, Savers terms accepted, and a tick that full retail labels are present. It opens the normal Savers
  listing form, filled in. Units leave the lot only when the Savers listing is published. If the listing had a resale
  limit such as "Not for retail sale", the seller is warned and must confirm before continuing.
- **R-SM-LEFT-04** **Donate:** creates a Saveful Connect listing through the existing service, with weight filled in.
- **R-SM-LEFT-05** **Record in Make Food Count:** where it went (animal feed, compost, landfill, other). Available to all
  sellers; the Make Food Count report itself still needs that module.
- **R-SM-LEFT-06** Units can be split across several choices. Each unit is counted **once** in the outcome ledger
  (`SOLD_TO_BUSINESS` when an order completes, `DONATED` when the charity collects, and so on). NFHC stock can't go to
  Savers or Connect.

## 11. Recalls  (M17A, M17B)

- **R-SM-REC-01** Head office or a site admin flags a batch: product, reason, what buyers should do, contact, and the
  legal tick. A preview shows how many buyers and cartons are affected before sending.
- **R-SM-REC-02** In one go: listings of the batch are removed, open requests and offers closed, undelivered orders
  cancelled without commission, and every buyer who received or ordered it is alerted by push **and** email, whatever
  their notification settings.
- **R-SM-REC-03** The same batch listed on **Savers** from this lot is recalled there too, using the existing Savers
  recall. The seller sees both results.
- **R-SM-REC-04** The alert names the seller even if its name was hidden: safety comes first. Only affected buyers see it.
- **R-SM-REC-05** The buyer acknowledges with "I've isolated the stock". The seller and Saveful see who has not. One
  reminder after 24 hours. Someone limited to some sites sees the recall, but only the purchases from their sites.
- **R-SM-REC-06** Delivered but unconfirmed orders: automatic confirmation stops and the buyer decides. Completed orders
  stay final and commission is not refunded (PDF scenario 5).
- **R-SM-REC-07** A sent recall can't be deleted. A correction is a new message on the same recall.

## 12. Notifications

All by push and email unless switched off; ★ can't be switched off.

| Type | To | When |
|---|---|---|
| `SELL_MORE_APPROVED`, `_REJECTED`, `_SUSPENDED` ★ | business | admin decision |
| `SELL_MORE_ORDER_REQUESTED` | seller | Buy Now; again with 4 hours left |
| `SELL_MORE_ORDER_CONFIRMED`, `_DECLINED`, `_EXPIRED`, `_CANCELLED` | other side | status change |
| `SELL_MORE_OFFER_RECEIVED`, `_COUNTERED`, `_ACCEPTED`, `_DECLINED`, `_EXPIRED` | other side | offer change; again with 4 hours left |
| `SELL_MORE_MESSAGE` | other side | new message, grouped per conversation |
| `SELL_MORE_INVOICE_ADDED`, `_DISPATCHED`, `_DELIVERED` | buyer | order progress |
| `SELL_MORE_CONFIRM_REMINDER` | buyer | business days 1, 3, 5 |
| `SELL_MORE_ORDER_COMPLETED`, `_REJECTED_DELIVERY` | seller | buyer confirms, reports or rejects |
| `SELL_MORE_WHOLE_LOT_PRICE_NEEDED`, `_LISTING_ENDED` | seller | R-SM-LST-05, R-SM-LST-15 |
| `SELL_MORE_CHARGE_FAILED` ★, `_LISTINGS_PAUSED` ★ | seller head office | R-SM-FEE-08 |
| `SELL_MORE_RECALL` ★ | affected buyers | R-SM-REC-02 |
| `SELL_MORE_SAVED_SEARCH` | buyer | R-SM-MKT-06 |

- **R-SM-NOT-01** Sent only to people who can open the screen: right site and permission, or head office.

## 13. Reporting

- **R-SM-RPT-01** Sales = accepted value of orders **completed** in the period. You keep = sales − commission.
- **R-SM-RPT-02** Food sold = weight of accepted units; unknown weight is counted separately, never guessed.
- **R-SM-RPT-03** Sell-through = units sold ÷ units listed, for listings that started in the period; relisted stock
  counts once.
- **R-SM-RPT-04** Repeat buyer = an earlier completed order with the same seller.
- **R-SM-RPT-05** Buyer figures (M14): spent = accepted value; saved = accepted share of the saving shown at purchase.
- **R-SM-RPT-06** Saveful revenue = commission + top-ups + onboarding, without GST, after credits.
- **R-SM-RPT-07** M01, D08, D11 and every CSV use the same queries, so the figures always match.

## 14. Data model (svforb, new tables only)

`SellMoreProfile` (org, roles, business type, terms, reviewer, reason) · `StockLot` · `StockLotDocument` ·
`SellMoreListing` · `SellMoreListingFormat` · `SellMoreDeclaration` · `SellMoreListingEvent` · `SellMoreSavedSearch` ·
`SellMoreSavingFlag` · `SellMoreOffer` · `SellMoreOfferRound` · `SellMoreThread` · `SellMoreMessage` · `SellMoreOrder` ·
`SellMoreOrderEvent` · `SellMoreInvoice` · `SellMoreDeliveryReport` (with photos) · `SellMoreStockHold` ·
`SellMoreCharge` · `SellMoreChargeAttempt` · `SellMoreRecall` · `SellMoreRecallRecipient` · `SellMoreLeftover` ·
`SellMoreMarketSetting` (minimum order, saving limit, hours, rounds, business days, holidays, NFHC, free months).

- `SaversOrder` is **not** reused: it needs a public customer, a collection window and a payment.
- One hold per request, offer or order. Accepting moves the hold; it is never released and taken again.
- Reporting columns `snapshotGroupId`, `snapshotClusterId`, `snapshotTerritoryId` on listings and orders, as in Savers.
- Search index on the listing's location for live rows, plus indexes for every list and timer query.

## 15. The client's six scenarios (PDF p37–38) = required tests

| # | Story | Result |
|---|---|---|
| 1 | Buy Now: 40 cartons at $12 | $480; all accepted; $48 commission |
| 2 | Whole lot asked $8,000, offer $7,000, counter $7,600, accepted | Listing sold out; $760; covers the $99 |
| 3 | 5 pallets = 200 cartons, $2,200; 12 damaged | 188 accepted = $2,068; $206.80 |
| 4 | Delivered, buyer silent | Reminders; confirmed after 5 business days; commission charged |
| 5 | Batch L2391 recalled after delivery | Buyers alerted; sale stays final; commission kept |
| 6 | 16 of 20 pallets sold | Whole-lot price withdrawn; 4 pallets go through M16; each counted once |
