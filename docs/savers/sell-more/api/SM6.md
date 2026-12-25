# API handoff: SM6 — Buying: requests, offers and messages

**Built:** 25 Dec 2026 · **Gate: NOT RUN YET.** · **Unblocks:** BM4, BM5, PM1, PM2.

Routes as CONTRACT B.5. Points to know:
- `POST market/:id/buy` answers 201 with the **Order** (SM7). `POST market/:id/offers` 201 Offer, `question` 201 Thread.
- For the whole lot send `format: WHOLE_LOT, quantity: 1`. `priceMinor` is per format unit (whole lot: for everything).
- `PRICE_CHANGED` carries `details.goodsMinor` (buy) or `details.totalMinor` (accept): show it and ask again.
- **Offer:** `askingMinor` and `currentMinor` are **totals** for the quantity (M09 "Asking $360 · Offer $315");
  `askingPriceMinor`, `currentPriceMinor` and `rounds[].priceMinor` are per format unit. `counterRange { fromMinor, toMinor }`
  (per unit) is set when the caller can counter. Also: `formatQuantity`, `weightKg`, `threadId`, `closeReason`, `orderId`.
- `accept` needs `expectedTotalMinor` = `currentMinor` and answers with the **Order**, already `CONFIRMED`.
- Offer actions: `ACCEPT, COUNTER, DECLINE, WITHDRAW, REPLY`. `COUNTER` is missing when there is no price left between the two.
- **Thread:** `kind`, `role`, `title`, `reference`, `listingId`, `orderId`, `other`, `unread`, `actions`, `lastMessage`,
  `messages` (oldest first, 50 at most), `hasMore`; older ones with `?before=<message id>`. The list has `messages: []`.
- Contact details are refused (`CONTACT_IN_TEXT`) until the order is confirmed; a hidden seller's own name too.
- Limits per user and minute: buy and offer 30, messages 30.
- Jobs: `offers.timers` (1 minute), `orders.timers` (1 minute), `orders.reminders` (15 minutes).
