<!-- Synced copy of ~/Documents/saveful/savers-milestones/milestones/7-sell-more-later.md. Edit the master, then run scripts/sync-docs.sh. -->

# Sell More (B2B marketplace) — later milestone outline

> **Replaced on 25 Dec 2026.** Sell More is now planned in full in [`sell-more/`](sell-more/README.md): rules, contract and
> milestones. This outline is kept for history only.

**Status: NOT in the current build.** The user chose "Savers + the seven shared foundations" now. Sell More's own
screens are built **after Savers launches** (brief §34: "in parallel only if this does not slow Savers down").
This file is the outline so the foundations are built in the right shape. Do **not** start any task here without
a go-ahead from Basir. When approved, expand each milestone into the same detail as `1-svforb.md`.

Source: brief v1.8 §34–§44; screens `docs/savers/design/sell-more/` (M01–M17B, D08–D11).

## What the Savers build already provides (foundations, brief §35)
| # | Foundation | Built in | Sell More adds |
|---|---|---|---|
| 1 | Module registry + org/site switches (`SELL_MORE`, ORG scope) | svforb S2 | turning it on per org, D06/D07 rows |
| 2 | Fee engine per module, tiered marginal brackets, enterprise overrides | svforb S1 | Sell More fee schedules (onboarding, $99 monthly credited against 10% commission) |
| 3 | One product + stock record, packaging hierarchy, allocations across pathways | svforb S3 | stock lots (batch, condition, location, dates), formats (unit/carton/pallet/whole lot) |
| 4 | Order model with `module` column + per-module state machine | svforb S7 | B2B states (Enquiry → Offer → Confirmed → Invoiced → Dispatched → Delivered → Confirmed by buyer → Completed; Expired, Declined, Cancelled, Partly delivered, Rejected, Disputed) |
| 5 | One business verification (`OrganisationVerification`) + `canSell`/`canBuy` flags | svforb S1 | ABN auto-check, manual approval, eligibility for "not for human consumption" |
| 6 | Outcomes ledger by pathway (`SOLD_TO_BUSINESS`) | svforb S11 | lines on D01 / insights |
| 7 | Saved business payment method (SetupIntent) | svforb S4 | automatic commission charges after delivery confirmation |

## Later milestones (outline)
**svforb**
- SM1 Verification & roles: ABN lookup (ABR API), approval queue (admin), seller/buyer profiles (brief §36), buyer
  spending approval limits.
- SM2 My Inventory: products (reuse), stock lots, packaging calculator (20 × 40 × 12 → 9,600 units / 3,840 kg).
- SM3 Listings: 4-step create, formats from one balance, minimum order value (platform floor setting, proposed $250),
  savings-claim rules (comparison price, max discount setting, proposed 70%), hidden supplier name, resale
  restrictions, NFHC listing type with eligibility filter.
- SM4 Buying: search, Buy Now (24 h confirm), offers (24 h expiry, 3 counter rounds), enquiries/messages, reservations.
- SM5 Orders: confirm, invoice record/upload, dispatch, delivery confirmation (5 business days auto-confirm, accepted
  quantities), disputes (commission held), batch-based recalls, private ratings.
- SM6 Fees: commission on accepted quantity ex GST/freight, charged on confirmation to saved method, month-end top-up
  to $99, failed charge retries (3 over 7 days → pause new listings), tax invoices / monthly statement.
- SM7 Remaining stock: Sell Again, Connect, Savers (single products/cartons only, retail-labelling confirmation),
  MFC record.
- SM8 Reporting & notifications (brief §43).

**Saveful-Business app**: M01–M17B screens, B01 Sell More card, B04C stock across modules.
**Saveful-enterPrise**: D08 seller reporting, D10 marketplace search, D09 admin fees & settings, D11 marketplace
overview, Sell More sidebar entry (NEW).
**sv1 / saveful-app / saveful-india-web**: no Sell More work (B2B only).

## Still to confirm (brief §44) — ask before building
Onboarding fee and free period; commission brackets after pilot; minimum order floor and savings-claim limit; legal
terms (Sell More section, moving stock to Savers); animal-feed rules by state; prices outside Australia.
