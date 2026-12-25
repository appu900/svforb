# Sell More: milestone folder

Everything needed to build **Sell More** in svforb (backend), saveful-for-business-rn (business app) and
Saveful-enterPrise (web portal). Written 25 Dec 2026 from the client's PDF *Saveful Savers draft screens* (51 pages)
and a check of the code in all three repos.

## What Sell More is, in plain words

**Savers** sells surplus food to the public. **Sell More** sells surplus stock from one business to another, in bulk.

Example: a dairy has 20 pallets of yoghurt it won't sell in time. It lists them by the carton ($12), by the pallet
($440) or as a whole lot ($8,000). A café group finds them and presses **Buy Now**, or **makes an offer**.

1. **Seller adds stock**: product, batch number, best-before, pallets and cartons (M02, M03).
2. **Seller lists it** in 4 steps: stock, how to sell, delivery, review (M04–M07).
3. **Buyer finds it** by product, distance, quantity and price, then buys, offers or asks a question (M11–M13).
4. **Seller answers within 24 hours.** Offers can go up to 3 rounds each. The stock is held meanwhile (M09).
5. **Seller invoices and delivers.** The buyer pays the seller directly (M10).
6. **Buyer confirms delivery**, in full or in part. No reply for 5 business days counts as confirmed (M14, M15).
7. **Saveful charges the seller 10%** of the accepted goods, on the seller's saved card.
8. **Leftover stock** can be sold again, moved to Savers, donated or recorded (M16). A bad batch can be recalled (M17).

**How Saveful earns:** each month a seller pays the higher of its 10% commission or $99. Buyers pay nothing.

**Biggest difference from Savers:** Saveful never touches the purchase money. There is no checkout, payout or refund;
only Saveful's own fee is charged.

| | Savers | Sell More |
|---|---|---|
| Buyer | The public, in the Saveful app | Another business, in this app or the portal |
| Amounts | One bag or item | Cartons, pallets, whole lots |
| Payment | Through Saveful (Stripe) | Buyer pays the seller's invoice |
| Saveful's fee | 20% after processing fee | 10% of accepted goods, at least $99 a month |
| Hand over | Customer swipes in store | Collected, freight or seller delivers |
| Colour | Blue `#0060C7` | Purple `#7E42FF` |

## Files

| File | Purpose |
|---|---|
| `BASE_PROMPT.md` | Rules for every session. Read it first |
| `SPEC.md` | Business rules (`R-SM-…`), statuses, money, data model |
| `CONTRACT.md` | Every endpoint, error code, push and socket event |
| `DESIGN.md` | Colours, screen map, screens with no design |
| `TESTING.md` | Quality bar, gates, required scenarios and abuse cases |
| `CLIENT_QUESTIONS.md` | Open questions, and the default used until answered |
| `TRACEABILITY.md` | Every PDF page and screen → milestone |
| `MILESTONES.md` | **This repo's** milestones (different in each repo) |
| `api/` | Backend handoff notes (`SM0.md` …), added as milestones finish |

All files except `MILESTONES.md` are the same in the three repos. Change one, then copy it to the other two in the same
change. The Savers master folder is on Basir's computer: he should copy this folder into it, or his `sync-docs.sh` may
overwrite `SELL_MORE_LATER.md`.

## Build order

| Step | svforb | App | Portal | What you can show |
|---|---|---|---|---|
| 1 | SM0, SM1, SM2 | BM0, BM1 | PM0, PM5 | A business sets up and is approved |
| 2 | SM3, SM4 | BM2, BM3 | | Stock added and listed |
| 3 | SM5, SM6, SM7 | BM4, BM5 | PM1 | Find, buy, offer. The API can run a full deal |
| 4 | SM8, SM9 | BM6, BM7 | PM2 | Deliver, charge the fee, leftovers, recalls |
| 5 | SM10, SM11 | BM8 | PM3, PM4 | Notifications, reports, Saveful admin |
| 6 | SM12 | BM9 | PM6 | Release |

A screen milestone starts only when the backend milestones in its "Needs" column are done.
**SG1, SG2, SG3** finish the open Savers items and can run at any time.

## Status (all repos)

🔨 = built; something is still to be tested (see below). ✅ = built and tested locally (automatic tests, and the screens on an Android emulator or in the browser), 25 Dec 2026. Change it here and in the repo's `MILESTONES.md`.

| svforb | | App | | Portal | |
|---|---|---|---|---|---|
| SM0 Groundwork | ✅ | BM0 Foundation | ✅ | PM0 Foundation | ✅ |
| SM1 Fees and settings | ✅ | BM1 Home and setup | ✅ | PM1 Buyer marketplace | ✅ |
| SM2 Verification and roles | ✅ | BM2 Inventory | ✅ | PM2 Seller workflows | ✅ |
| SM3 Inventory | ✅ | BM3 Create listing | ✅ | PM3 Seller reporting | ✅ |
| SM4 Listings | ✅ | BM4 Marketplace and offers | ✅ | PM4 Saveful admin | ✅ |
| SM5 Marketplace | ✅ | BM5 Listings, offers, enquiries | ✅ | PM5 Plans and modules | ✅ |
| SM6 Buying | ✅ | BM6 Orders and delivery | ✅ | PM6 QA and release | 🔨 |
| SM7 Orders and delivery | ✅ | BM7 Leftovers and recalls | ✅ | SG3 Finish Savers | 🔨 |
| SM8 Charging | ✅ | BM8 Notifications and links | ✅ | | |
| SM9 Recalls and leftovers | ✅ | BM9 QA and release | 🔨 | | |
| SM10 Notifications | ✅ | SG2 Finish Savers | 🔨 | | |
| SM11 Reports and admin | ✅ | | | | |
| SM12 Hardening | 🔨 | | | | |
| SG1 Finish Savers | 🔨 | | | | |

Still to be tested: real card charges with Stripe test keys (SM12), a load test (SM12), real iPhones and Android phones
(BM9), the deployed portal (PM6), and the Savers screens touched by SG1–SG3 by hand (their automatic tests pass).

## How to run a milestone

1. Open the right repo and say **"Do SM0"** (or BM0, PM0 …). One milestone per session.
2. Check the report: tests, side-by-side screens, open points.
3. Commit, tick the status, then start the next one.

## Switches (all off until launch)

| Repo | Switch | Meaning |
|---|---|---|
| svforb | `SELL_MORE_ENABLED` | Off = every Sell More route is 404 and no Sell More job runs |
| Portal | `NEXT_PUBLIC_SELL_MORE_ENABLED` | `1` on, `admin` admin preview, anything else off |
| App | `SELL_MORE_LAUNCHED` in `src/config/features.ts`, `EXPO_PUBLIC_SELL_MORE_ENABLED` for test builds | The env value is ignored on the production channel, like Savers |

Until SM0 is live, **do not switch Sell More on for a real organisation**: per-site billing charges a flat $99 at once.

## Decisions taken

- Branch: `main` in every repo (user, 25 Dec 2026). Sell More stays hidden by its switches.
- Sell More has its own tables, routes and screens. Savers screens change in three places only: the Home card (B01),
  the Sell More stock line on product details (B04C), and a colour option on shared components that defaults to blue.
- Basir's go-ahead: the older docs ask for it before Sell More starts. Tell him before SM0 is deployed.
