<!-- Synced copy of ~/Documents/saveful/savers-milestones/DESIGN.md. Edit the master, then run scripts/sync-docs.sh. -->

# Saveful Savers — Design guide for frontend teams (v1.0)

Source: `milestone-docs/Saveful-Savers-and-Sell-More-screens-v1.8` (colour guide page 51, per-screen colour
comments in the Canva deck). Each frontend repo has a copy of its screens under `docs/savers/design/`
(PNG = picture, `code/*.html` = clickable reference; open `code/index.html` in a browser).

**Rules from the colour guide**
1. One colour per module, shown only on that module's screens, so users always know which marketplace they're in.
2. Eggplant `#4B2176` stays the app's main colour: menus, the **selected tab**, and main action buttons in the
   consumer app.
3. Red `#B3261E` is never a module colour — only refunds, failures, rejections, no-shows and recalls.
4. Eggplant Vibrant `#7E42FF` is for Sell More only.
5. Font: **Saveful Regular, SemiBold, Bold** throughout. (Already installed in every frontend repo — the
   milestone font files are byte-identical; do **not** copy them again.)

## 1. Tokens

| Token (new name) | Hex | Use |
|---|---|---|
| `saversBlue` / `savers-blue` | `#0060C7` | Savers headers, buttons (business app), headings, icons, prices, selected options, live collection panel, fork ratings. White text 6.0:1. |
| `savefulBlue` / existing `blueberry` | `#007EFF` | Header ribbon and chart bars **only** — never behind small text. |
| `saversMidBlue` / `savers-blue-mid` | `#B3D5F9` | Card borders |
| `saversBlueTint` / `savers-blue-tint` | `#E6F2FF` | Panels, chips, icon tiles, "You receive about…", gift/help text, food being listed, selected dropdown row |
| `eggplant` (existing) | `#4B2176` | Selected tab; consumer action buttons (View Offer, Buy now, Pay, Apply, swipe); Make Food Count |
| `eggplantTint` / `savers-eggplant-tint` | `#F1EAF8` | Order codes, pause/withdraw panels, info notes (C10 "Only swipe…") |
| `connectGreen` / `savers-green` | `#317248` | Saveful Connect, donations, savings, success, paid, verified, live, collected |
| `greenTint` / `savers-green-tint` | `#E3F3E8` | "Customer saves" panel (business app) |
| `mint` (consumer) / `savers-mint` | `#E1F7E0` | Consumer: Savi messages, savings, "Paid", "Already paid for", meal ideas |
| `orangeTint` / `savers-orange-tint` | `#FFEBD6` | Waiting / time running out / things to check: Processing, grace period, issues awaiting reply |
| `alertRed` / `savers-red` | `#B3261E` | Refunded, Failed, closing & refunding, no-shows, recalls |
| `disabledGrey` / `savers-disabled` | `#DAD6DE` | Publish / Pay disabled until the box is ticked |
| `businessCream` | `#FDFFEA` | Background, business app Savers screens |
| `consumerCream` | `#FFF9F1` | Background, consumer app Savers screens |
| `card` | `#FFFCFA` | Card surface |
| `ink` | `#1D1B20` | Body text |
| `muted` | `#5E5966` | Secondary text |
| Sell More (later): `sellMoreVibrant` `#7E42FF`, `sellMoreLight` `#AB84FF` (ribbon/chart only), `sellMoreBorder` `#D9C8FF`, `sellMoreTint` `#F1EAFF` |
| Desktop portal: keep the **live portal green `#2D5F4F`** (design says `#2C5545`; the live portal and admin use `#2D5F4F` — the live value wins). Savers blue for the Savers menu icon, tabs, section markers and Savers figures; Saveful blue for chart bars; green for donations and collected orders; orange tint "Processing"; red tint "Refunded/Failed"; green banner for Saveful's donation. |

## 2. Where tokens go in each repo (do not rename existing tokens)

| Repo | File | How |
|---|---|---|
| Saveful-Business | `src/theme/colors.ts` → add an exported `savers` object (like `MFC`/`cc` feature palettes) | `savers.blue = '#0060C7'`, `savers.blueTint`, `savers.midBlue`, `savers.green = '#317248'`, `savers.greenTint`, `savers.eggplantTint`, `savers.orangeTint`, `savers.red`, `savers.disabled`, `savers.cream = '#FDFFEA'`, `savers.card`, `savers.ink`, `savers.muted`, `savers.ribbon = palette.blueberry`. Existing `palette.creme #FEFFED` and `kale #3A7E52` stay for non-Savers screens. |
| saveful-app | `tailwind.config.js` `theme.extend.colors` → nested `savers: {...}` like `savi: {...}` | classes `bg-savers-blue`, `bg-savers-blue-tint`, `border-savers-blue-mid`, `text-savers-green`, `bg-savers-mint`, `bg-savers-cream`, `bg-savers-orange-tint`, `text-savers-red`, `bg-savers-disabled`. Reuse existing `eggplant`, `blueberry` (`#007EFF`), `eggplant-vibrant`. Fix the existing typo `Saveful-BoldItallic` while there. |
| Saveful-enterPrise | `app/globals.css` `@theme inline` **and** `tailwind.config.ts` (both, they mirror) + `lib/ui/palette.ts` | `--color-savers-blue`, `--color-savers-ribbon`, `--color-savers-blue-tint`, `--color-savers-green`, `--color-savers-orange-tint`, `--color-savers-red`. |
| saveful-india-web | `app/globals.css` `@theme inline` **and** `tailwind.config.ts`; charts via `color` props, not by changing `ANALYTICS_CHART_COLORS` | `--color-savers-blue #0060C7`, `--color-savers-ribbon #007EFF`, `--color-savers-green #317248`. Admin's own dark green `#2D5F4F` stays for tabs/buttons/inputs. |

## 3. Typography and components (business app / consumer app)
- Headers: Savers screens in the business app use a **Savers-blue header bar** (back arrow, "Saveful Savers",
  site pill "📍 Melbourne" on the right); bottom menu Home · Listings · Insights · Updates · Account with the
  **selected tab eggplant**; Listings tab is selected on Savers listing screens, Insights on B17–B23.
- Consumer Savers screens: blue header with `#007EFF` ribbon swirl and uppercase title (e.g. "COLLECT MY FOOD"),
  round back button; bottom menu **Feed · Make · Savers · Track · Nutrition**; active tab highlighted only.
- Step header on listing creation: 1 Food details · 2 Price & collection · 3 Confirm listing (business app has
  `components/listing/ListingStepper` — reuse it with Savers colours).
- Quantity stepper (− 5 +) with blue-tint buttons; chips for Food type / Food date; date & window pickers
  as tappable rows with chevrons.
- Swipe to confirm (C10): eggplant pill, mint circular knob with arrow, label "Swipe to confirm collected".
- Five forks: 5 tappable fork icons, unselected outline, selected Savers blue, accessible labels "1 fork … 5 forks".

## 4. Screen → repo index
| Screens | Repo | Copied to |
|---|---|---|
| B00–B24 (+ B04C, B10.1, B11.1) | Saveful-Business | `docs/savers/design/business-app/{png,code}` |
| C01–C15 (+ C02.1–C02.3, C03, C05, C07.1, C08C.1, C09.1, C09.2, C12.1, C12.2) | saveful-app | `docs/savers/design/consumer-app/{png,code}` |
| D01–D03, D05–D07 (+ browser versions of B-flows) | Saveful-enterPrise | `docs/savers/design/desktop/{png,code}` + `docs/savers/design/business-app/code` (copy for PF2) |
| D04 | saveful-india-web | `docs/images/savers-analytics/D04-Savers-analytics-admin.png` + HTML in `docs/savers/design/desktop/code/` |
| M01–M17B (Sell More, later) | Saveful-Business | `docs/savers/design/sell-more/code` (HTML only; D08–D11 are in the desktop folder) |
| Colour guide (`5-Colour-guide`) | every frontend | `docs/savers/design/colour-guide.png`. Briefing pages (how it works, pricing, scenarios) stay in `milestone-docs/…/pages/` (not copied, ~30 MB). |

## 5. Images
Reference food images in the screen pack (`code/images/*.png`: bag, banana, connect, croissant, mfc, pastry,
salad, sandwich, yoghurt) are illustrative. Production "standard Saveful images" per category are served by
svforb (`GET /savers/taxonomy → standardImages`) from S3/CDN, not bundled in apps. App-bundled art (icons, empty
states) goes in `assets/savers/` (kebab-case `savers-*.png|webp`); consumer icons go through
`scripts/build-saveful-icons.mjs` (needs `tab-savers`, `ic-map-pin`, `ic-bag-dollar`, `ic-fork`).
