# Sell More: design guide

The client's screens are the design. For every screen look at the picture (`../design/sell-more/png/`, portal:
`../design/desktop/png/`), then open the HTML beside it for exact wording, sizes and colours. Colour guide:
`../design/colour-guide.png`. Names, dates and amounts in them are examples.

The pictures are in the app and portal repos (`docs/savers/design/`). svforb has no design folder: use the app repo's copy.

## 1. Colours

| Name | Hex | Use |
|---|---|---|
| `vibrant` | `#7E42FF` | Headers, buttons, headings, icons, prices, selected options |
| `light` | `#AB84FF` | Header ribbon and chart bars only, never behind small text |
| `border` | `#D9C8FF` | Card borders |
| `tint` | `#F1EAFF` | Panels, chips, calculated totals. **Not** Savers' `eggplantTint` (`#F1EAF8`) |
| Eggplant | `#4B2176` | Selected bottom tab, Make Food Count |
| Green | `#317248` | Verified, live, saving, success, donating |
| Orange tint | `#FFEBD6` | Time running out, price needed, allergens |
| Red | `#B3261E` | Recalls, reject, failed charges. Nothing else |
| Grey | `#DAD6DE` | Button not ready yet |
| Savers blue | `#0060C7` | Only the "Sell to the public on Saveful Savers" card and Savers figures |
| Cream | `#FDFFEA` | App background |

Portal pages keep the portal's green (`#2D5F4F`, as Savers does) for verified, completed and links; Sell More tabs,
buttons and figures are purple. Font: Saveful, already installed.

## 2. App screens

| Screen | File | Milestone |
|---|---|---|
| B01 Home card "Sell or Buy Stock" | `../design/business-app/…/B01-Business-Home` | BM1 |
| M01 Sell More home | `M01-Sell-More-Home` | BM1 |
| M02 My Inventory · M03 Stock lot | `M02-My-Inventory` · `M03-Stock-Lot` | BM2 |
| B04C Product details, Sell More line | `../design/business-app/…/B04C-Product-Details` | BM2 |
| M04 · M05 · M06 · M07 Create a listing | `M04-Create-Listing-Stock` … `M07-Create-Listing-Review` | BM3 |
| M11 Search · M12 Listing · M13 Make an offer | `M11-Marketplace-Search` · `M12-Listing-Buyer` · `M13-Make-Offer` | BM4 |
| M08 My listings · M09 Offers and enquiries | `M08-My-Listings` · `M09-Offers-Enquiries` | BM5 |
| M10 Order · M14 My purchases · M15 Confirm delivery | `M10-Order-Detail` · `M14-My-Purchases` · `M15-Confirm-Delivery` | BM6 |
| M16 What's left? · M17A · M17B Recalls | `M16-Remaining-Stock` · `M17A-Flag-Recall` · `M17B-Recall-Alert` | BM7 |

Bottom bar: the usual five tabs, with the tab each design shows selected. Inside Sell More, **Listings** opens M08.

## 3. Screens with no design

Built from the same parts and style, wording marked `[DRAFT]`, and shown to the client before release.

| Screen | How we build it | Milestone |
|---|---|---|
| Seller and buyer setup, waiting, rejected | Like B00, in purple | BM1 |
| **The buyer's way in.** Home says "Sell or Buy Stock", but M01 is only for sellers | M01 gets a "Buy stock" row below its four tiles: **Find stock** (M11) and **My purchases** (M14). A business that only buys sees these first and no seller tiles | BM1 |
| Add or edit product, add stock lot | Product: existing Savers form fields. Lot: M03 empty | BM2 |
| Buyer states, pickup times, comparison price pickers | Bottom sheets like Savers' pickers | BM3 |
| Search filters | Sheet with the D10 filter groups | BM4 |
| Conversation | Simple message list, reached from M09, M10, M12 | BM5 |
| Orders list (seller) | M14 layout | BM6 |
| Buyer's order detail | M10 layout with the buyer's actions | BM6 |
| Invoice details | Sheet: number, terms, file | BM6 |
| Goods returned | Sheet from M10 and M16 | BM7 |
| Fees and unpaid charge | Card on M01 leading to the fee summary | BM8 |
| People and permissions | Portal and app list with two switches | BM1, PM2 |

Two small mistakes in the pictures, not to be copied: M08's bars don't match their numbers (use the real percentage), and
M11 shows stock counts that differ from M08.

## 4. Portal pages

| Page | File | Path | Milestone |
|---|---|---|---|
| D08 Seller reporting | `D08-Sell-More-reports` | `/business/sell-more/[tab]` (+ `/site`, enterprise `/sell-more`) | PM3 |
| D10 Marketplace | `D10-Sell-More-marketplace` | `/business/sell-more/market` | PM1 |
| Purchases, offers, saved searches | D10 tabs | `/business/sell-more/purchases`, `/offers`, `/saved-searches` | PM1 |
| Seller work: inventory, list stock, orders, recalls | M-screens laid out wider | `/business/sell-more/inventory`, `/list`, `/orders`, `/recalls` | PM2 |
| D11 Admin overview + Businesses, Listings, Orders, Recalls | `D11-Sell-More-admin-overview` | `/admin/sell-more/[tab]` | PM4 |
| D09 Fees and settings | `D09-Sell-More-fees` | `/admin/sell-more/fees-settings` | PM4 |
| D06 · D07 | `D06-…` · `D07-…` | existing pages | PM5 |

Sell More sits directly under Saveful Savers in every side menu, with a purple NEW badge.

## 5. Feel

- One main action per screen, full width, near the thumb. The rest is quieter.
- Money and quantities line up on the right. Never cut off a price.
- Deadlines in words: "18 h left", then "35 min left", with orange tint. Never a bare date for something urgent.
- After an action, say what happened and what comes next: "Offer sent. The seller has 24 hours to answer."
- Going back in the 4 steps never loses anything.
- Animations are short (150–250 ms) and respect "reduce motion".
- Text can grow to 200% without breaking; touch targets are at least 44 pt.
