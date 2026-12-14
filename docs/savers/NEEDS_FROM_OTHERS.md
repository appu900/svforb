<!-- Synced copy of ~/Documents/saveful/savers-milestones/NEEDS_FROM_OTHERS.md. Edit the master, then run scripts/sync-docs.sh. -->

# What we need from others (inputs that code cannot produce)

Every item names **who** provides it and the **first milestone it blocks**. Nothing here may be invented by an AI
session: if an item is missing when its milestone starts, build against a test value / placeholder, flag it in the
report, and do not release.

## 1. Decisions (Basir / product owner)
| # | Decision | Default in the plan | Blocks |
|---|---|---|---|
| D9 | Tips leaves the tab bar; opened from the Tips row on the Feed home (as C01 shows) | as stated | A0b |
| D10 | Order reference `SV-` + 6 chars | as stated | S7 |
| D11 | Several listings from one shop in one checkout (brief §17) | API ready, app buys one listing per checkout | A4 |
| D12 | Module billing (brief §21.2) | **answered Dec 2026**: opt-in, in advance, one invoice, billing code per site → S16 | S16 |
| D13 | "Verified consumer" = existing email-OTP sign-up; name required | as stated | V2 |
| D14 | Admin "marketplace communications" area; "Departments" in multi-site reporting | departments answered (Groups/Clusters/Territories → R-RPT-14); communications: recipients + channels still open (Q6) | S12, PB1, PF1 |
| — | Unauthenticated svforb routes listed in S0 (`/proximity/*`, `/geo/nearby-charities`, `/search/driver/*`, `PATCH /organization/ccordinates/:id`): lock down or leave | ask in S0 | S0 |
| — | Markets: NZ/UK launch data (prices, recipients, tax) and how NZ/UK sites get their market | NZ DRAFT, UK NOT_SET_UP; set per site by admin | S1 |
| — | Default module prices ($49 single MFC; multi $69/$69/$99) confirmed | as SPEC R-MOD-05 | S2 |
| — | Cancellation policy when a consumer deletes their account with future paid orders | cancel + refund | S10 |
| D1–D8 | Min discount, min order, payout account level, nominee without app, ratings display, other markets, support SLA, background location | SPEC §15 defaults | various |

## 2. Accounts, keys and secrets (Basir / DevOps)
| Item | Where it goes | Blocks |
|---|---|---|
| Stripe Connect (client's explicit choice) on the existing Stripe account (AU): test + live keys, **Connect Express enabled**, branding, platform terms | svforb existing Stripe key env | S4 |
| Two Stripe webhook endpoints + secrets (`STRIPE_PAYMENTS_WEBHOOK_SECRET`, `STRIPE_CONNECT_WEBHOOK_SECRET`) | svforb env | S4 / S7 |
| Generated secrets: `SAVERS_CODE_ENC_KEY`, `SAVERS_CODE_HMAC_PEPPER`, `PLATFORM_ADMIN_BOOTSTRAP_SECRET` | svforb env | S0 / S7 |
| HMAC key pairs: svforb ↔ sv1 (`SV1_2026A` both directions), svforb ↔ india-web (`INDIA_WEB_2026A`) | svforb, sv1, india-web env (DEPLOYMENT) | S6 / V1 / W0 |
| `PORTAL_ORIGIN` (portal URL) | svforb + Saveful-Business (`EXPO_PUBLIC_PORTAL_ORIGIN`) | S4 / BA1 |
| Stripe publishable key | saveful-app `EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY`, portal `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | A0 / PF2 |
| Apple Pay: confirm merchant id (`merchant.com.saveful.app` assumed), create it, upload the Payment Processing certificate to Stripe | Apple developer + Stripe | A0 |
| Google Pay enabled in Stripe | Stripe | A4 |
| A staging svforb + sv1 + Mongo, and a production DB index plan approved by the sv1 owner | DevOps | BA10 / V8 |
| The database the user confirms for the S15 full run | Basir | S15 |
| `k6` installed (`brew install k6`) | dev machine | S15 / V8 |

## 3. Content, copy and design (design / content team)
| Item | Blocks |
|---|---|
| Terms text + version for business activation (R-ACT-02) and consumer purchase terms (R-ORD-02) | S4 / A4 |
| Donation recipient confirmed ("Thankful for Farmers (Thankful Foundation)") and share (10% of commission) | S1 |
| Approved food safety and allergen wording (brief §31 "validate local requirements and wording") | S5 / BA3 |
| Copy for screens with no design: BA9 (recurring, bulk, site defaults), PF2 desktop flows (reuse B-screen copy), PF4 Market settings, D04 funnel strip, gift open-in-app page | BA9 / PF2 / PF4 / W2 / W3 |

## 4. Releases and reviews (Basir / mobile lead)
| Item | Blocks |
|---|---|
| Saveful-Business native build (new `savefulbusiness` scheme + socket.io-client) and store release | BA0 → BA10 |
| saveful-app native build (Stripe, calendar, keep-awake, location plugin, `/savers` app links) + App Store review notes (physical goods via Stripe, location strings, Apple Pay entitlement) | A0 → A10 |
| sv1 `savers` rollout rule: `minAppVersion` = the new app version, then percent | A10 |
| saveful-india-web deployed with AASA / assetlinks for `/savers/*` on admin.saveful.app **before** gift links ship | W3 → A7 |
| Real iOS + Android devices for QA | BA10 / A10 |

Note: maps use OpenStreetMap like the Saveful-Business app (no Google Maps key). The public OSM tile server has a
fair-use policy; if consumer map traffic grows large, a paid tile provider may be needed later (same applies to the
business app today).
