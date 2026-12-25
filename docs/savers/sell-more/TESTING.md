# Sell More: quality bar and tests

## 1. Quality bar (every milestone)

| | Must be true |
|---|---|
| **Looks right** | Each screen compared side by side with the client's picture at the same size: layout, spacing, colour, icons, exact wording. Differences fixed or listed with the reason |
| **Complete** | Loading, empty, error, offline, no permission, expired, waiting for approval, very long names, very large numbers, 200% text, small phone |
| **Easy** | Clear next step, nothing typed is lost, double tap does nothing twice, keyboard never covers the field, screen-reader labels |
| **No loopholes** | The milestone's abuse cases (§4) each have a test |
| **Safe** | Role, site and organisation checks tested on every route: another organisation gets 404 |
| **Savers unharmed** | All Savers tests pass; with the switch off, nothing on screen changes |
| **Reviewed** | Code review done, real findings fixed, gate green |

## 2. Gates

| Repo | Commands |
|---|---|
| svforb | `npx tsc --noEmit` · `npm run lint` · `npm run build` · `npm test` · `npm run test:savers:int` · `npm run test:savers:e2e` · `npm run test:sell-more:e2e` (from SM0) · `npm run migrations:check` |
| App | `npm test` · `npm run typecheck`. On 25 Dec: 606 tests pass, 23 old type errors. None may be added |
| Portal | `npm run check` · `npm run build` |

`npm run lint` in svforb changes files: check its diff. `test/jest-int.json` already picks up any `*.int-spec.ts`.
Rules are tested under their id: `it('R-SM-LST-05 withdraws the whole-lot price after a part sale')`.

## 3. Required scenarios (svforb e2e; SM12 runs all)

| # | Scenario | From |
|---|---|---|
| T1–T6 | The client's six scenarios with exact amounts (SPEC §15) | SM7, SM8, SM9 |
| T7 | 20 buyers at once for stock that covers 5 → 5 succeed, never oversold | SM6 |
| T8 | Whole-lot offer and a carton Buy Now at the same moment → one wins | SM6 |
| T9 | Accept, counter and expiry at the same moment → one result, stock right | SM6 |
| T10 | Timer job stopped: late accept is still refused, then the sweep cleans up once | SM6 |
| T11 | Confirm delivery and auto-confirm at the same moment → one completion, one charge | SM7, SM8 |
| T12 | Auto-confirm across a weekend, a holiday, daylight saving and time zones | SM7 |
| T13 | Every job run twice, and Stripe failing halfway → no double charge | SM8 |
| T14 | Month end: $0, $600, $2,400, free month, switched off mid-month, failed commission | SM8 |
| T15 | Rate change tomorrow → today's order keeps its rate | SM8 |
| T16 | Leftovers split four ways → every unit counted once | SM9 |
| T17 | Recall with a live listing, open offer, undelivered, delivered and completed orders, and a Savers listing | SM9 |
| T18 | Hidden seller: scan **every** buyer response, push and email for name, ids, address, SKU, batch, contact | SM5, SM6, SM10 |
| T19 | Existing Savers listing of a product that also has a Sell More lot still publishes | SM3 |
| T20 | Turning Sell More on and off creates no Stripe call | SM0 |

## 4. Abuse cases

| Try to | Must happen | Milestone |
|---|---|---|
| Read or change another business's lot, listing, offer, order, document, conversation | 404 | all |
| Buy your own stock, from any site or login of the organisation | 409 | SM5, SM6 |
| Buy or sell while pending, rejected or suspended | 403 | SM2 on |
| Give yourself permission or approve yourself | 403 | SM2 |
| Send your own price or total | Ignored or 409 | SM6 |
| Lock up stock with many offers | Limit reached | SM6 |
| Accept your own offer, act out of turn, a 4th round, or after expiry | 409 | SM6 |
| Get the seller's identity from ids, links, photos, errors, distance, old notifications | Nothing found | SM5, SM10 |
| Swap contact details to skip the fee | Message refused | SM6 |
| Never mark delivery to avoid commission | Buyer can confirm; admin sees it | SM7 |
| Accept more than ordered, a negative or a part number | 400 | SM7 |
| Confirm twice, or reject after confirming | Same order returned, or 409 | SM7 |
| Upload a program renamed to `.pdf`, a huge file, or open someone's link | Refused | SM3, SM7 |
| Switch the module off to dodge the month's fee | Top-up still due | SM8 |
| List again while fees are overdue | 403 | SM8 |
| Sell the same leftover pallet twice, or on Savers too | 409 | SM9 |
| Recall another business's batch | 404 | SM9 |
| Show a fake 95% saving | Not shown above the limit; buyers can flag it | SM4, SM5 |

## 5. Test data
`npm run sell-more:dev-fixtures` (SM0 starts it, each milestone adds to it, local test database only): the client's own
examples. Fresh Valley Dairy (seller, Dandenong), Green Leaf Catering (buyer, Port Melbourne), Harbour Wholesale,
Northside Foodservice, a Shepparton grower, a pending business and a suspended one, with lots L2391, L2377, L2402, L2340.

## 6. Final walk (BM9, PM6)
Two phones or a phone and a browser, one seller and one buyer. Do the six scenarios from start to end on iOS, Android,
Chrome and Safari, with Stripe in test mode. Then repeat scenario 1 with poor network and with large text.
