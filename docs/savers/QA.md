<!-- Synced copy of ~/Documents/saveful/savers-milestones/QA.md. Edit the master, then run scripts/sync-docs.sh. -->

# Saveful Savers — QA walk (release gate)

Run on **staging** (Stripe test mode, `SAVERS_ENABLED=true`) after every repo's last milestone. Record pass/fail with
device/browser and build number. Any fail blocks release. Scenarios E1–E20 (TESTING.md) must already pass in CI.

## Setup
- Org A single-site (Melbourne, VIC), Org B enterprise with 3 sites (VIC, NSW, QLD); Stripe Connect test accounts
  verified; consumers C1 (new), C2 (returning, saved card), C3 (gift recipient).

## Business app (Saveful-Business) — iOS + Android
1. Activation B00: every step; payout onboarding returns to the app; Activate disabled until ready; backup card via portal link.
   B02 shows only List Food, My Listings (count), See Who Is Collecting (count), Donate Now; org without Connect can still reach Savers.
2. Create a bag and an item (B05–B08); validation errors show on fields; scheduled vs live; saved bag "List this" opens B06A directly.
3. Manage (B10): price/qty edit, version conflict (edit on two devices), pause/resume, withdraw unsold.
4. Collections (B11–B15): code verify (wrong code, wrong site, lock after 5 tries), handover; consumer swipe appears live.
5. After window (B11.1): allow late 15 min; no-show after grace; B16 relist / donate (Connect listing created) / close.
6. Close for today (B10.1): paid orders refunded, listings paused, consumers notified.
7. Insights B17–B23 numbers equal svforb fixture/report; payments statuses; donation banner.
8. Issues B24: reply, accept refund. Push for every SAVERS_* type opens the right screen.
9. View-only enterprise user: no write buttons anywhere.
10. Billing (S16): a failed subscription payment (Stripe test card `4000 0000 0000 0341`) → one push "Your payment didn't go
   through" + email per attempt, opens billing; paying it → "Payment received, thanks". Opt-in preview/confirm from billing.

## Consumer app (saveful-app) — iOS + Android
1. Flag off: app unchanged (Hack/Tips tab). Flag on: Feed · Make · Savers · Track · Nutrition; Feed home matches C01
   (Savers near you, six tiles, no Kitchen wins, Tips row opens Tips); Savers tab opens C02 with no back arrow.
2. Location allowed / denied / saved places; explore, search, filters, map.
3. Checkout: new card, 3DS, decline, Apple Pay / Google Pay, saved card, price changed, sold out during checkout,
   reservation expiry, airplane mode mid-payment (status recovers).
4. C08A → C10 swipe inside window; swipe disabled before window; fallback code path by staff → C11 asks "I received my
   food"; skip it, then acknowledge later from My Orders → My Kitchen updates once.
5. C11 rating, My Kitchen items added once (replay safe), C14 recipes; C13 My Savings totals (WEEK/MONTH/YEAR/ALL;
   a partial refund lowers them, a full refund removes the purchase; a gift shows the money to the buyer only and the
   food, without any price, to the recipient).
6. Nominee (C08B) and gift (C08C → C09/C09.1/C09.2, expired link); recipient never sees price; after decline, resend
   to someone else; switch an order to a gift before collection. Saved cards: remove a card in Account.
7. Cancel before cutoff (full refund) and after cutoff (blocked); report issue with photo; outcome push.
8. Discovery notifications: radius, times, daily cap, pause; deep link rechecks availability.
9. Account deletion → svforb consumer anonymised; orders retained; works with svforb down (retried later).
10. Funnel: open the Savers tab, a Savers push, discover, an offer, checkout, pay → rows in `savers_funnel_events`;
    next morning `savers_funnel_daily` has the day (Melbourne date, market). Receipt email button opens My Orders.

## Portal (Saveful-enterPrise) — Chrome + Safari, 1280/1440
1. Savers menu with NEW badge (business, enterprise, site workspace, admin) only with flag on.
2. D01–D03 six tabs, filters in URL, CSV/Excel equal to tables; single-site hides Sites tab.
3. Browser workflows: activation, list food, collections board, issues.
4. D07 switch Savers off at a site → its listings hidden immediately; fee preview from next month.
5. Admin: D05 market change with reason (history + audit), D06 prices/modules, orders search/refund, issues triage.
6. Module billing (S16, Stripe test mode): org on a plan is unchanged until it confirms; confirm → plan runs to the 1st;
   (use a test clock) on the 1st one invoice, one line per site "<Site> · <Module> · <code>", D06 fixture = $882;
   switch MFC on mid-month → prorated invoice now; off → "until 1 <month>", no credit, gone next invoice; back on before
   the 1st → no charge. Admin sets a billing code (audited); `GET /admin/billing/past-due` lists a failed org.

## Admin analytics (saveful-india-web)
1. D04 Savers tab KPIs equal svforb analytics for the same period/market; per-currency rows; CSV.
2. `/savers/gift/{token}` on desktop shows open-in-app; on phone opens the app.

## Money reconciliation (finance sign-off)
For 20 test orders across outcomes: Stripe dashboard charges, transfers, refunds and reversals equal svforb ledger
entries and B22/D02 rows to the cent; donation accrual = 10 % of commission.
