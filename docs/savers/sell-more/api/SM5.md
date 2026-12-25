# API handoff: SM5 — Marketplace

**Built:** 25 Dec 2026 · **Gate: NOT RUN YET.** · **Unblocks:** BM4, PM1.

Routes as CONTRACT B.4. Points to know:
- `siteId` is required on search and detail. Lists work as `category[]=A&category[]=B` or `category=A,B`.
- **Card** also has `price.format`, `price.currency`, `currency`. With a format filter the card shows that format's price.
- **Detail** also has `deliveryMethods`, `freightPaidBy`, `savingFormat`, `unitsPerCarton`, `cartonsPerPallet`, `maxRounds`.
  `pickup.times` is ready-made text. `product.id` is the listing's id (the real one could link two listings of a hidden seller).
- **Quote** also has `taxMinor`, `totalMinor`, `available` (units). It always answers 200; show `problems[].text`.
- Opening a listing: 409 `NOT_AVAILABLE` (ended, paused, sold), `REGION_NOT_ALLOWED`, `OWN_LISTING`; 404 when it doesn't exist.
- A listing whose remaining stock is below its own minimum is not in the search results.
- **Saved searches:** `filters` as in the search; optional `siteId`. The alert is about stock listed after saving.
- **Admin:** `GET /admin/sell-more/saving-flags?status=OPEN|HIDDEN|KEPT`,
  `POST …/:id/resolve { decision: HIDE|KEEP, reason }`. One decision answers all open flags of that listing.
- Limits per user and minute: search and detail 120, quote 180, flag 10 → 429 `SELL_MORE_RATE_LIMITED`.
