# API handoff: SM4 — Listings

**Built:** 25 Dec 2026 · **Gate: NOT RUN YET.** · **Unblocks:** BM3, PM2.

Routes as CONTRACT B.3. Every POST except `check` needs an `Idempotency-Key`. More fields than the contract:
- **Listing:** `statusLabel`, `pauseReason` (`SELLER|MODULE_OFF|SUSPENDED|FEES_OVERDUE`), `weightKg`, `platformMinimumMinor`,
  `notHumanAvailable` (show the M04 choice only when true), `commissionText`, `endsAt`, `siteTimezone`.
- **Row:** `version`, `siteId`, `siteName`, `siteTimezone`. `endsAt` is the last second of the last day, so it reads as the
  right date.
- **check:** `termsVersion`, `termsUrl`. `commissionText` is "10% commission", for "…including the {commissionText}."
- `formats` has every way the lot can be sold; ones never priced have `enabled: false` and `null` prices.
- `PATCH` `formats`: ones left out stay as they are. The whole lot needs no minimum.
- `comparison: null` turns the saving off. `saving.reason` tells the seller why it isn't shown.
- Actions: `EDIT DELETE PUBLISH PAUSE RESUME END WHOLE_LOT_PRICE LEFTOVER RECALL`.

A public listing's quantity can only go down. Sending the old whole-lot price again after a part sale does **not** confirm it:
use `whole-lot-price`. Timers run every minute.
