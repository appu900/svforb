# API handoff: SM7 — Orders and delivery

**Built:** 25 Dec 2026 · **Gate: NOT RUN YET.** · **Unblocks:** BM6, PM1, PM2.

Routes as CONTRACT B.6. Every POST answers 200 with the Order as the caller sees it.
- **List:** `counts { active, completed }`; rows are full Orders (without `contact` and lot `documents`).
- **Order** also has: `contact { name, phone, email }` of the other side and lot `documents[]` once confirmed; `pickup` or
  `deliverTo`; `freightText`; `agreedFrom`/`agreedTo`; `carrier`, `tracking`; `note`; `closeReason`, `closedBy`;
  `receive { format, orderedQuantity, pricePerFormatMinor }` = what M15 asks for; `recallId`.
- `GET /sell-more/orders?listingId=` = only the orders of that listing. `productId` (seller only) is what a recall needs.
- `steps[].title` and `detail` are ready-made texts. The invoice is optional, so its step can stay `TO_DO` in a finished order.
- `confirm` takes `agreedFor` (`YYYY-MM-DD`) and optionally `agreedFrom` with `agreedTo` (`HH:mm`).
- `invoice` (PUT) can be repeated until the order is final. Upload the file first with purpose `INVOICE`.
- `receive`: fewer than ordered needs `reason`; 0 is a rejection. Photos: purpose `DELIVERY_PHOTO`, at most 5.
- `returns`: `returnedUnits` + every `notReturned[].units` = `delivery.notAcceptedUnits`.
- `cancel` needs a reason once the order is confirmed.
- Buttons come from `actions[]`; the same function checks the request.
