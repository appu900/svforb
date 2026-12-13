<!-- Synced copy of ~/Documents/saveful/savers-milestones/TRACEABILITY.md. Edit the master, then run scripts/sync-docs.sh. -->

# Traceability: every screen and brief section → spec → milestone

Use it to check nothing was missed. A row without a milestone is a gap: raise it before building.
Section numbers: "SPEC §" = SPEC.md; "Brief §" = Technology Development Brief v1.8.

## Screens
| Screen | What | SPEC | Backend | Frontend |
|---|---|---|---|---|
| B00 | Savers activation (+ backup card) | §4 R-ACT, §11 (foundation #7) | S1, S4 | BA1 · PF2 (web) |
| B01 | Business home Savers card | §4 | S2, S4 | BA1 |
| B02 | Savers home: operational actions only (List Food, My Listings, See Who Is Collecting, Donate Now) | §4, §10.2 | S5, S8 | BA1 |
| B03 | List food (bag / item) | §5.1 | S3 | BA2 · PF2 |
| B04A/B04B | My Products bags / items (List this → B06A/B06C) | §5.1 R-PRD-02 | S3 | BA2 · PF2 |
| B04C | Product details + stock across pathways | §5.1 R-PRD-03, §5.10 | S3 | BA2 · PF2 |
| B05A/B05C/B05C1 | Create bag / item, category dropdown | §5.2, §5.4 R-LST-01..05 | S5 | BA3 · PF2 |
| B06A/B06C | Price & collection | §5.3 R-LST-06..10 | S1 (estimate), S5 | BA3 · PF2 |
| B07A/B07B | Summary + declaration | §5.5 R-LST-07 | S5 | BA3 · PF2 |
| B08A/B08B | Published | §5.6 R-LST-20 | S5 | BA3 · PF2 |
| B09 | My listings | §5.7 R-LST-30 | S5 | BA4 · PF2 |
| B10 | Manage listing | §5.7 R-LST-31..34 | S5, S9 | BA4 · PF2 |
| B10.1 | Close for today | §5.9 R-CLS | S9 | BA4 · PF2 |
| B11 | Collections | §8.3 R-COL | S8 | BA5 · PF2 |
| B11.1 | After collection window (grace, late, no-show) | §8.1, §8.3 | S8 | BA5 · PF2 |
| B12 | Preparation summary | §8.3 | S8 | BA5 · PF2 |
| B13 | Verify code | §8.2 R-COL-03 | S8 | BA5 · PF2 |
| B14 | Confirm handover | §8.2 R-COL-04/05 | S8 | BA5 · PF2 |
| B15 | Collection complete | §8.2 R-COL-05 | S8 | BA5 |
| B16 | Remaining food (relist / donate / close) | §10.1–§10.2 R-CON | S11 | BA6 · PF2 |
| B17 | Savers insights overview | §12 | S12 | BA7 |
| B18 | Sales activity | §12 R-RPT-09 | S12 | BA7 |
| B19 | Bags and items | §12 | S12 | BA7 |
| B20 | Top sellers | §12 | S12 | BA7 |
| B21 | Customer insights | §12 R-RPT-07/10 | S12 | BA7 |
| B22 | Payments (all statuses, CSV export) | §8.5 R-PAY-06/07 | S9, S12 | BA7 |
| B23 | Food donated | §10.2 R-CON-03 | S11, S12 | BA7 |
| B24 | Customer issues | §8.4 R-ORD-30..36 | S11 | BA6 · PF2 |
| C01 | **Feed home** with Savers near you, six tiles, Tips row | §6 R-DSC-06, D9 | S6, V1 | A1 (+ A0 tab swap) |
| C02, C02.1–C02.3 | Explore (Savers tab), location, filters, categories | §6 R-DSC-01..05 | S6, V1 | A1 |
| C03 | Choose location | §6 R-DSC-05, D8 | V1 | A1 |
| C05 | Map | §6 R-DSC-07 | S6, V1 | A2 |
| C06A/C06B | Bag / item offer (+ meal ideas) | §6, §7 | S6, V1 | A3 |
| C07A/C07B/C07.1 | Checkout, returning, payment method | §7 R-ORD-01..11 | S7, V2 | A4 |
| C08A | Order confirmed | §7 | S7, V3 | A4 |
| C08B | Someone collecting (nominee) | §8.6 R-GFT | S10, V5 | A7 |
| C08C/C08C.1 | Gift this food / shared | §8.6 R-GFT | S10, V5 | A7 |
| C09/C09.1/C09.2 | Gift received / accepted / declined (+ resend, switch) | §8.6 R-GFT-05/08 | S10, V5 | A7 |
| C10 | Collect my food (live, swipe, code) | §8.2 R-COL-01..09 | S8, V4 | A6 |
| C11 | Collection complete (+ "I received my food" after staff handover) | §8.7 R-PST, R-COL-04 | S8, V2, V4 | A6 |
| C12 | My Orders (+ receipt, acknowledge receipt, saved cards) | §8.1 labels, R-ORD-10 | S7, S8, S10, V2, V5 | A5 |
| C12.1 | Cancel order | §8.4 R-ORD-20/21 | S9, V2 | A5 |
| C12.2 | Report an issue | §8.4 R-ORD-30..36 | S11, V5 | A5 |
| C13 | My Savings (Track) | §8.7 R-PST-04 | V7 | A8 |
| C14 | Let's cook (in the Make stack) | §8.7 R-PST-02 | V4 | A6 |
| C15 | Favourites | §6 | V1 | A3 |
| D01 | Savers overview (portal) | §12 | S12, PB1 | PF1 |
| D02 | Sales & payouts (+ statements) | §8.5, §12 | S12, S13, PB1 | PF1 |
| D03 | Site comparison | §12 | S12, PB1 | PF1 |
| D04 | Savers analytics (Saveful admin) | §12 R-RPT-12/13 | S13 task 6, V7 | W1, W2 |
| D05 | Commission & donation settings (+ market settings) | §3 R-MKT, §13 | S1, PB2 | PF4 |
| D06 | Plans & modules (admin, per org) | §11 R-MOD | S2, PB3 (billing: S16 ⏸) | PF5 |
| D07 | Sites & modules (enterprise admin) | §11 R-MOD | S2, PB3 | PF3 |
| D08–D11, M01–M17B | Sell More | — | later (7-sell-more-later) | later |

## Brief v1.8 sections
| Brief | Topic | Where |
|---|---|---|
| §1–§3 | Overview, principles, target audiences | SPEC §0–§2 |
| §4 (4.1–4.4) | Registration, commercial access, access channels (web parity), activation | SPEC §2, §4, §11; S1, S2, S4; BA1, PF2 |
| §5–§6 | Retailer experience, dashboard (B02 operational only) | SPEC §4; BA1 |
| §7 (7.1–7.3) | Saver Bags, Saver Items, validation & food safety | SPEC §5.1–§5.5; S3, S5; BA2, BA3 |
| §8 (8.1–8.4) | My Products, listing efficiency, multi-site library, barcode (later) | SPEC §5.1, §5.8; S3, S14; BA2, BA9, PF2 |
| §9 | Inventory and availability | SPEC §5.10, R-INV; S3, S5, S7; BA4 |
| §10 (10.1) | Orders, collection verification, receipt acknowledgement | SPEC §8.2–§8.3; S8; V2, V4; BA5, A5, A6 |
| §11 | Saveful Connect integration | SPEC §10.2; S11; BA1 (Donate Now), BA6 |
| §12 | Make Food Count integration | SPEC §10.3; S11 |
| §13 (13.1–13.5) | Business insights, multi-site, desktop reporting | SPEC §12; S12, PB1; BA7, PF1 (Departments = Groups/Clusters/Territories: R-RPT-14, S5, S7, S12, PB1, PF1) |
| §14 | Consumer experience (C01 Feed home, tab bar) | SPEC §6, D9; A0, A1 |
| §15 | Discovering food, search, filters | SPEC §6; S6, V1; A1–A3 |
| §16 | Notifications and geolocation | SPEC §9, §14; V3, V6; A9 |
| §17 (17.1) | Purchasing journey, saved cards, gifts | SPEC §7, §8.6; S7, S10; V2, V5; A4, A5, A7 (multi-item: D11) |
| §18 | Make and My Kitchen integration | SPEC §8.7; V1 (meal ideas), V4; A3, A6 |
| §19 | My Orders and food ratings | SPEC §8.1, §8.7; S10; V2, V5; A5, A6 |
| §20 | Consumer savings and impact | SPEC §8.7 R-PST-04; V7; A8 |
| §21 (21.1–21.2) | Revenue model, pricing, module switching and billing | SPEC §3, §11; S1, S2, PB3; billing R-MOD-06/07 → S16, PF5 |
| §22 | Payment processing and settlement | SPEC §8.5; ARCHITECTURE §5; S4, S7–S9 |
| §23 | Cancellations, refunds, no-shows | SPEC §5.9, §8.4; S9, S11; BA4, BA6, A5 |
| §24 (24.1) | Saveful administration, desktop admin | SPEC §13; PB2, PB3; PF4, PF5 (communications: waiting on CLIENT_QUESTIONS Q6) |
| §25 | Marketplace analytics (capture from launch) | SPEC §12 R-RPT-12/13; S13, V7; W1–W2, A9 |
| §26 | Global marketplace requirements | SPEC §3; S1 |
| §27 | Core technical requirements | SPEC §2, §14; ARCHITECTURE §4; S0, S15, V0 |
| §28 | Listing and transaction lifecycle | SPEC §5.6, §8.1; S5, S7, S8 |
| §29 | Proposed Phase 1 | SPEC §0; all milestones; TESTING, QA |
| §30 | Phase 2 (courier etc.) | Out of scope; `fulfilmentType` stored |
| §31 | Decisions to confirm | SPEC §15 D1–D14 |
| §32–§33 | Technology delivery, strategic importance | README, this plan (no build work) |
| §34–§44 | Sell More | 7-sell-more-later.md; foundations §35 in S1–S4, S7, S8, S11 |
