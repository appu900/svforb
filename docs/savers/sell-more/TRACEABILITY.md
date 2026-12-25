# Sell More: where every part of the client's PDF is built

PDF: *Saveful Savers draft screens*, 51 pages, 24 Dec 2026. Pages not listed are Savers only.

## Pages

| Page | Content | Rules | svforb | App | Portal |
|---|---|---|---|---|---|
| 5 | Sell More has its own pricing | §9 | SM1 | | |
| 6 | Switching modules on and off | R-SM-FEE-06, Q9 | SM0 | | PM5 |
| 12 | Larger B2B amounts may suit Sell More | background only | | | |
| 14 | B01 Home card | §2 | SM2 | BM1 | |
| 15 | B04C one stock balance | R-SM-INV-07 | SM3 | BM2 | |
| 33 | D06, D07 | §9 | SM0, SM1 | | PM5 |
| 35 | How it all works | §3–§11 | all | all | all |
| 36 | Pricing | §9 | SM1, SM8 | BM8 | PM3, PM4 |
| 37 | Scenarios 1–3 | §15 | SM6–SM8 | BM4–BM6 | PM1 |
| 38 | Scenarios 4–6 | §15 | SM7–SM9 | BM6, BM7 | PM2 |
| 40 | M01, M02, M03 | §4 | SM3, SM11 | BM1, BM2 | PM2 |
| 41 | M04–M07 | §5 | SM4 | BM3 | PM2 |
| 42 | M08, M09, M10, M16 | §5, §7, §8, §10 | SM4, SM6, SM7, SM9 | BM5, BM6, BM7 | PM2 |
| 44 | M11, M12, M13 | §6, §7 | SM5, SM6 | BM4 | PM1 |
| 45 | M14, M15 | §8 | SM7 | BM6 | PM1 |
| 46 | M17A, M17B | §11 | SM9 | BM7 | PM1, PM2 |
| 48 | D08, D10 | §6, §13 | SM5, SM11 | | PM1, PM3 |
| 49 | D09, D11 | §9, §13 | SM1, SM11 | | PM4 |
| 51 | Colours | `DESIGN.md` §1 | | BM0 | PM0 |

## Screens

| Screen | Contract | svforb | Built in |
|---|---|---|---|
| B01 Home card | B.1 `setup` | SM2 | BM1 |
| B04C Sell More stock | `/savers/products/:id` | SM3 | BM2 |
| M01 Home | B.1 `home` | SM2, SM11 | BM1, BM8 |
| M02 Inventory | B.2 `inventory` | SM3 | BM2, PM2 |
| M03 Stock lot | B.2 `lots`, `documents` | SM3 | BM2, PM2 |
| M04 Stock | B.3 create | SM4 | BM3, PM2 |
| M05 How to sell | B.3 `PATCH` | SM4 | BM3, PM2 |
| M06 Delivery | B.3 `PATCH` | SM4 | BM3, PM2 |
| M07 Review | B.3 `check`, `publish` | SM4 | BM3, PM2 |
| M08 My listings | B.3 list, `whole-lot-price` | SM4 | BM5, PM2 |
| M09 Offers and enquiries | B.5 `offers`, `threads` | SM6 | BM5, PM2 |
| M10 Order | B.6 `orders/:id` | SM7, SM8 | BM6, PM2 |
| M11 Search | B.4 `market` | SM5 | BM4, PM1 |
| M12 Listing | B.4 `market/:id`, `quote`; B.5 `buy` | SM5, SM6 | BM4, PM1 |
| M13 Make an offer | B.4 `quote`; B.5 `offers` | SM6 | BM4, PM1 |
| M14 My purchases | B.6 list, B.5 `offers` | SM6, SM7, SM11 | BM6, BM8, PM1 |
| M15 Confirm delivery | B.6 `receive`, `reject` | SM7 | BM6, PM1 |
| M16 What's left | B.8 `leftover` | SM9 | BM7, PM2 |
| M17A Flag a recall | B.8 `recalls` | SM9 | BM7, PM2 |
| M17B Recall alert | B.8 `recalls/:id` | SM9 | BM7, PM1 |
| D06 Plans and modules | B.11, §C terms | SM1 | PM5 |
| D07 Sites and modules | B.11 | SM0, SM1 | PM5 |
| D08 Reporting | B.7, B.9 | SM8, SM11 | PM3 |
| D09 Fees and settings | §C `markets`, `overrides` | SM1 | PM4 |
| D10 Marketplace | B.4 | SM5 | PM1 |
| D11 Admin overview | §C | SM2, SM11 | PM4 |

## From the older outline (`../SELL_MORE_LATER.md`)

| Item | Now |
|---|---|
| ABN check, approval queue, profiles | SM2 |
| Buyer spending limits | Not in the PDF: Q11 |
| Invoice record, dispatch, disputes with commission held | SM7. Commission is only charged on accepted goods, so nothing needs to be held |
| Private ratings | Not in the PDF, not planned |
| Failed charge retries, pause new listings | SM8 |
| Reporting and notifications | SM10, SM11 |
