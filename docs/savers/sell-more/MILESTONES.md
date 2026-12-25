# Sell More milestones: svforb (backend)

Read `BASE_PROMPT.md`, then `SPEC.md`, `CONTRACT.md` and `TESTING.md`. Paths below are from the repo root.
`MC/` = `src/modules/marketplace-core/`, `SV/` = `src/modules/savers/`, `SM/` = `src/modules/sell-more/` (new).

**Every milestone also needs:** the quality bar and gate in `TESTING.md` §1–2, its abuse cases from §4, the API handoff
(Swagger, `api/SMx.md`, fixtures) and dev fixtures for what it adds.

| # | Milestone | Needs | Unblocks | Status |
|---|---|---|---|---|
| SM0 | Groundwork and billing fix | none | everything, BM0, PM0 | ✅ built and tested locally |
| SM1 | Fees and market settings | SM0 | PM5 | ✅ built and tested locally |
| SM2 | Verification, roles, setup | SM1 | BM1 | ✅ built and tested locally |
| SM3 | Inventory | SM2 | BM2 | ✅ built and tested locally |
| SM4 | Listings | SM3 | BM3 | ✅ built and tested locally |
| SM5 | Marketplace | SM4 | BM4, PM1 | ✅ built and tested locally |
| SM6 | Buying: requests, offers, messages | SM5 | BM4, BM5, PM1 | ✅ built and tested locally |
| SM7 | Orders and delivery | SM6 | BM6, PM1 | ✅ built and tested locally |
| SM8 | Charging | SM7 | BM6, launch | ✅ built and tested locally |
| SM9 | Recalls and leftovers | SM7 (SM8 for amounts) | BM7, PM2 | ✅ built and tested locally |
| SM10 | Notifications and live updates | SM9 | BM8 | ✅ built and tested locally |
| SM11 | Reports and admin | SM8, SM9 | BM8, PM3, PM4 | ✅ built and tested locally |
| SM12 | Hardening and release | all | BM9, PM6 | 🔨 built, last checks open (README) |
| SG1 | Finish the open Savers items | none | SG2, SG3 | 🔨 built, last checks open (README) |

---

## SM0: Groundwork and billing fix
**Why first:** switching Sell More on today bills a flat $99, and new sites have no market.

Tasks
1. **Baseline:** run the whole gate, write down the results.
2. **Switch:** `SELL_MORE_ENABLED` (default off), `SellMoreEnabledGuard` (404), jobs don't start when off. Shared routes
   that Sell More needs (`/savers/products`, taxonomy, photos, modules) work when **either** switch is on; every other
   Savers route still needs `SAVERS_ENABLED`.
3. **Billing fix** in `SV/modules-admin/module-billing.service.ts` (the `org:SELL_MORE` item near line 522): never create
   it, and the next sync removes one that exists, without a charge. Keep the $99 in the fee **preview** (D07 "$882 sites
   + $99 Sell More"). Write a **read-only** query that lists organisations with that Stripe item for Basir to run; if any
   exist, refunds are his decision.
4. **Module access:** `ModuleAccessService.isOrgEffective(orgId, module)`, an organisation-level guard (the site guard
   in `MC/modules/requires-site-module.ts` can't do this), and a Sell More switch-off handler in
   `MC/modules/module-switch.service.ts`, built like `registerSaversSwitchedOffHandler`. Sell More registers its own
   handler at SM4 (it pauses the listings in the same transaction).
5. **Site market and state:** set `Site.marketCode` wherever a site is created (`src/modules/auth/service/auth.service.ts`
   ×4, `src/modules/sites/service/sites.service.ts`, `src/modules/charity/service/charity.service.ts`) through one helper; add nullable `Site.state`, filled with
   `SV/activation/au-state.ts`. A guarded backfill script with `--dry-run`, not run on production by us.
6. **Errors:** `SM/sell-more.errors.ts` with every code in CONTRACT §D, same body as Savers. `AuditArea += SELL_MORE`.
   Register `/sell-more` and `/admin/sell-more` in `src/infra/http-cache/http-cache.domains.ts`, not cached.
7. **Test setup:** `test/sell-more/`, `test/jest-e2e-sell-more.json`, script `test:sell-more:e2e`, new tables in
   `test/utils/db.ts`, and a real `sell-more:dev-fixtures` (local test database guard) with TESTING §5 businesses.
   Allow a local fixtures folder in `savers:contract:write`, because the master folder is not on every computer.
8. **Docs:** nothing in `MC/` may import from `SM/`.

Accept when
- T20: on and off for a per-site-billed organisation makes no charge and no Stripe item. Savers S16 tests still pass, with
  only Sell More expectations changed.
- Switch off: every Sell More route is 404. `SELL_MORE_ENABLED` on with Savers off: products work, Savers listings are 404.
- A site made through each sign-up path has a market and a state.

---

## SM1: Fees and market settings
SPEC §9. Data for D09, D06, D07.

Tasks
1. `SellMoreMarketSetting`, dated like `MarketSettingVersion`: minimum order, saving limit, free months, answer hours,
   rounds, confirm days, holidays, open-request limit, NFHC on/off. AU values from the PDF in the seed.
2. **Rate resolver** in `MC/fees`: returns the whole rule (`FLAT_BPS`, `TIERED_MARGINAL`, `FIXED`) for commission, monthly
   and onboarding: organisation, then market, else `SELL_MORE_FEE_NOT_SET`. Keep `resolveCommissionBps` as it is for
   Savers. Calculate with the existing `computeFee`.
3. **One source:** `POST …/prices` with `sellMoreAgreement` also writes `OrgFeeOverride` rows; copy existing agreements
   once. `ModulePrice.SELL_MORE` is only used for display until its rows are gone.
4. Admin routes: markets, settings with date and reason, history, overrides, organisation terms with tiers, add market
   (CONTRACT §C). First possible date is tomorrow in the market's time zone.
5. D06/D07 responses: `sellMore.terms` and `startsOn`.
6. Turning the AU rate on for real is a launch step in the deploy guide, not part of a migration.

Accept when
- $8,000 → $800 flat and $725 tiered. Edges of each tier are exact. $0 and very large values work.
- No active rate → `SELL_MORE_FEE_NOT_SET`, and a test proves 20% is never used.
- Past, today and overlapping dates; an override beats the market; 0% and $0 deals work (D09 Harvest Fresh Group).
- Only platform admins can call them; every change is in the audit log with old and new values.

---

## SM2: Verification, roles and setup
SPEC §2, §3. Needed by BM1, PM2, PM4.

Tasks
1. `SellMoreProfile` (roles, business type, contact, terms, reviewer, reason, dates). `sellMoreStatus` stays the main state
   and gains `SUSPENDED`.
2. `SellMoreAccessService`: one place that answers can this person see, sell, buy, at which sites. Every later milestone
   uses it. Reuse the site rules of `ProductAccessPolicy` and `assertNotViewOnly`.
3. Setup, submit, members and payment-card routes (CONTRACT B.1). The card is the same one Savers saves.
4. Admin queue: list, detail, approve, reject, suspend, unsuspend.
5. Going back to `PENDING` when the ABN or name changes, wherever they can be edited.
6. ABN: the checksum stays. If an ABR key is set, look the ABN up; if the lookup fails, carry on without it.
7. Terms version from settings; a new version must be accepted before the next publish or purchase.

Accept when
- A table test covers every role × every action × own site, other site and other organisation.
- Pending, rejected, suspended, module off and view-only each give their own code.
- Nobody but head office can change permissions; nobody but a platform admin can approve; two admins at once → one result.

---

## SM3: Inventory
SPEC §4. M02, M03, B04C.

Tasks
1. `StockLot`, `StockLotDocument` with the CHECK of R-SM-INV-06 and the normalised batch key.
2. `packaging.ts`: pure functions for units ↔ cartons ↔ pallets, labels ("3 pallets, 4 cartons") and kg. All later code
   uses these. Decimal weights, never floats.
3. Lots service and routes, with allowed edits per state. Inventory search by name, SKU and batch.
4. **B04C stock** in `SV/stock/stock.service.ts`: include lots exactly as R-SM-INV-07. Do not create `StockBalance` rows.
5. **Private documents:** extend `src/uploads/s3/s3.service.ts` with private keys; allow PDF, JPEG and PNG for Sell More;
   on `complete` check size and the file's first bytes, and delete it if wrong. Unused uploads are removed after a day.

Accept when
- 20 × 40 × 12 = 800 cartons, 9,600 units, 9,600 kg. Part cartons, no pallets, no weight and 13 kg cartons also work.
- **T19:** a normal Savers listing still publishes when the product has a lot; the B04C example gives 36 / 6 / 24 / 0 / 6.
- Two edits at once, duplicate batch ("l 2391" = "L2391"), and lowering below what is listed are refused.
- A renamed program, a 50 MB file and another business's document link are refused.

---

## SM4: Listings
SPEC §5. M04–M08.

Tasks
1. `SellMoreListing`, `SellMoreListingFormat`, `SellMoreDeclaration`, `SellMoreListingEvent`, with CHECK, search index and
   snapshots. `listing-rules.ts` holds every rule as pure functions.
2. Routes of CONTRACT B.3: draft per step, check, publish, pause, resume, end, whole-lot price, list with tabs.
3. Publish in one transaction: lock, run checks, allocate stock, store the declaration, copy the product and lot details.
4. `onStockChanged(listing)`: the one function that updates sold out, back on sale and **Price needed**.
5. Timers: go live, end, and a 5-minute sweep that repairs missed ones. Follow `SV/listings` and `orders.queue.ts`.
6. Hooks: module off, suspended and overdue fees pause listings, each with its own reason; only listings paused for that
   reason come back.
7. Saving, "You keep about" and hidden description come from the server.

Accept when
- The M04–M07 example gives the exact numbers: $12.00 / $440 / $8,000, 33% off, keeps $10.80, five checks.
- One test per rule R-SM-LST-01 to 17, including: minimum that can never be reached, best-before before the end date, a 95%
  saving, editing with open offers, a lot listed twice.
- 6 of 20 pallets sold → whole lot withdrawn, "Price needed", others still on sale; a new price brings it back.
- Dates are right across daylight saving.

---

## SM5: Marketplace
SPEC §6. M11, M12, D10.

Tasks
1. Search with the filters, counts and sorts of CONTRACT B.4. Distance in PostGIS as in `SV/discovery/discovery.service.ts`.
2. **One presenter** builds everything a buyer sees (`buyer-view.ts`). No other code may return a listing or seller to a
   buyer. It decides hidden or shown (R-SM-MKT-04/05).
3. Listing detail and quote, using the listing rules from SM4.
4. Saving flags with the admin decision, saved searches with a daily alert job.
5. Limits per user on search, quote and flag. Text search treats special characters as plain text.

Accept when
- Each filter, each sort, state limits, paging without repeats, and the own-organisation rule are tested.
- **T18** for search, detail, quote, documents and errors: a scanner looks for every secret of the seller in the raw reply.
- 50,000 listings: search under 300 ms (95%), and the query plan uses the index.

---

## SM6: Buying: requests, offers and messages
**Sessions:** SM6a tasks 1–3 · SM6b tasks 4–6. SPEC §7. M09, M12, M13, part of M14.

Tasks
1. `SellMoreStockHold`, `SellMoreOrder`, `SellMoreOrderEvent`; `order-machine.ts` with the table of SPEC §8.
2. Buy Now with lock order R-SM-INV-08, price check, limits, idempotency (unique per organisation and key, with a body
   hash, like `SV/listings/bulk-listings.service.ts`), and the full copy of terms (R-SM-ORD-03).
3. Seller confirm and decline; buyer cancel; expiry timer plus a 1-minute sweep.
4. Offers: `SellMoreOffer`, `SellMoreOfferRound`; counter, accept, decline, withdraw; turns and rounds as a pure function.
5. Conversations and messages, unread counts, the contact check (R-SM-BUY-11) with a fair list of test sentences so that
   "2391 cartons at 12.50" is not refused.
6. Suspension, listing end and removal close open requests and offers in the same transaction.

Accept when
- **T7, T8, T9, T10** pass 50 times in a row on real Postgres.
- Scenario 2: $8,000 → $7,000 → $7,600 → accepted → `CONFIRMED`, listing sold out.
- Every offer state × every action × each side is in a table test.
- After any mix of actions, held + sold + withdrawn ≤ total (random-order test, 500 runs).

---

## SM7: Orders and delivery
**Sessions:** SM7a tasks 1–3 · SM7b tasks 4–6. SPEC §8. M10, M14, M15.

Tasks
1. Order list and detail for both sides with steps, texts and `actions[]`. Batch and seller show only when allowed.
2. Invoice with private file; collected, dispatched, delivered; cancel with a reason.
3. `business-days.ts`: pure function with weekends, holidays and time zone.
4. Receive with preview, partial accept, reasons and photos; reject; early receipt by the buyer.
5. Auto-confirm timer, 5-minute sweep and reminders; stuck-order reminders.
6. On completion, in one transaction: status, stock from held to sold, lot, `SOLD_TO_BUSINESS` outcome for accepted
   units, returns to check, and a `SCHEDULED` charge row that SM8 collects. Seller records returns.

Accept when
- **T1–T4** statuses and accepted values are exact; **T11, T12** pass. Delivered 12 Dec 2026 → confirmed at 00:00 on 19 Dec
  in Melbourne.
- Every status × action × side is tested; repeating an action gives the same order.
- A price that doesn't divide evenly (part of a whole lot) rounds as in R-SM-ORD-10.
- The seller can't see buyer-only data and the reverse; photos open only for the two sides and Saveful.

---

## SM8: Charging
SPEC §9. **Money: no shortcuts.** Stripe test mode only.

Tasks
1. `SellMoreCharge`, `SellMoreChargeAttempt`, with unique keys per order and per seller and month.
2. Collect through a **Stripe invoice** for each charge (line, GST, saved card). It gives a tax invoice PDF, which this
   repo has no other way to make. Extend the payment provider interface and `FakePaymentProvider`; don't touch
   `chargeSavedMethod`, which is worded for Savers.
3. GST: there is no tax setup in the code today. Use one Stripe tax rate per market, from settings.
4. Month-end job per seller time zone: top-up with R-SM-FEE-05 and 06. Onboarding fee once, if above $0.
5. Retries after 1, 3 and 7 days, then block and pause; pay now; a new card retries.
6. Webhooks: handle these invoices in `src/modules/payments`, ignore them in plan billing and in the Savers reconciliation,
   and add a daily check that our rows equal Stripe.
7. Monthly invoice for enterprises. Admin retry, waive and credit (credit note).

Accept when
- **T13, T14, T15** pass. $600 → $60 + $39. No sales → $99. $2,400 → $240. A failed commission still counts for the top-up.
- Money calculations have table tests with GST; row totals always equal the Stripe invoice.
- Killing the process between "Stripe charged" and "saved" and starting again gives one charge.
- Savers payouts, plan invoices and per-site billing tests are unchanged.
- One real run in Stripe test mode is written in the handoff: pay, decline, retry, credit.

---

## SM9: Recalls and leftovers
SPEC §10, §11. M16, M17A, M17B.

Tasks
1. Leftover view and the four options with reasons why one isn't available.
2. Sell Again as a new draft linked to the first listing. Savers: a prefilled draft through the Savers services; units
   move in the transaction that publishes it. Donate through `FoodListingService.createListing`, following
   `SV/listings/remaining.service.ts`, with an own link table and the outcome hook widened. Record outcomes.
3. Outcome readers: add the module where they only read Savers (`MC/outcomes/outcome-insights.query.ts`,
   `SV/insights/insights.query.ts`) **without** changing any Savers figure. Make Food Count shows Sell More too.
4. Recall preview, send, acknowledge, updates, reminder; the Savers part through `SV/recalls/recall.service.ts`.
5. Admin recall for an organisation.

Accept when
- **T5, T6, T16, T17** pass. Splitting 4 pallets four ways ends with nothing left and each kg counted once.
- Savers insight tests give the same numbers as before.
- A buyer sees only its own purchases in a recall, and a batch typed as "l2391" is found.
- If one alert fails to send, the others go out and the failed one is retried.

---

## SM10: Notifications and live updates
SPEC §12, CONTRACT §E, §F.

Tasks
1. Notifier next to `SV/notifications/savers-business-notifier.ts`: types, texts in one file, right people, once per event.
2. Email with a button to the portal page. Recall emails are always sent.
3. Preferences in the existing endpoint, grouped, with locked types.
4. Socket namespace `/sell-more` with organisation rooms chosen by the server.
5. Go through SM2–SM9 and connect every event of SPEC §12.

Accept when
- A table test proves type → people → channel for each row, both with preferences on and off.
- T18 for push and email. A user who lost access gets nothing. The same event sent twice arrives once.
- A socket can't join another organisation's room; it closes when the login ends.

---

## SM11: Reports and admin
SPEC §13, CONTRACT B.1 home, B.6 month, B.9, §C.

Tasks
1. `reports.query.ts`: one query layer for M01, M14, D08, D11 and all CSVs. Filters for enterprise groups as in Savers.
2. D08 tabs with paging and CSV (safe against formulas in cells, UTF-8, site time zone).
3. D11 overview, health checks, top sellers, exports. Admin lists and details for listings, orders, recalls, charges, flags.
4. Savers D01's "sold to businesses" and Home figures: check that they are right now that data exists.

Accept when
- With fixture data the D08 numbers are exact and equal in M01, D08, D11 and each CSV.
- 200,000 orders: each report under 500 ms (95%).
- Weeks and months are right in the organisation's time zone. A month with no data gives zeros, not errors.

---

## SM12: Hardening and release
Tasks
1. T1–T20 as one suite, run three times. All abuse cases of TESTING §4 have a test name in a table.
2. Load test: 200 people searching, 50 buying the same listing.
3. Security review of all Sell More routes; list of every route with its access rule.
4. OpenAPI, contract check against CONTRACT.md, final fixtures.
5. `api/DEPLOY.md`: order, env names, migrations with undo steps, seed, Stripe setup, turning the AU rate on, first pilot
   business, how to switch off. Alerts for failed charges, stuck jobs and count mismatches.

Accept when the whole gate is green, the security list is empty or accepted, and a trial deploy to a staging or local copy
follows the guide without extra steps.

---

## SG1: Finish the open Savers items
From the app repo's `docs/savers/BACKEND_REQUESTS.md`, checked against the code on 25 Dec 2026. Check each again first.

Tasks
1. App data: window start and end plus `listingId` on after-window no-shows; `imageUrl` in preparation and verified orders,
   and `kind`; commission rate per payment; proposed refund percent; issue outcome and resolved date; full split on the B00
   example.
2. Portal data: collected rate, no-shows and cancellations; sales by week; sell-through by category; `kind=ALL` for top
   sellers; time zone on payments; collected rate in totals; add a market; amounts per fee line and market rate; agreed
   commission and sites-only subtotal.
3. Donating with no known weight: own error code `SAVERS_WEIGHT_REQUIRED` instead of a general 400.
4. `savers:dev-fixtures` creates real data, as TESTING promises.
5. Ask the user: should choosing a site during Savers setup switch Savers on for it?

Accept when all fields are additions only, in `../CONTRACT.md`, with tests and a handoff `../api/SG1.md`.
