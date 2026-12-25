# API handoff: SM9 — Recalls and leftovers

**Built:** 25 Dec 2026 · **Gate: NOT RUN YET.** · **Unblocks:** BM7, PM2.

Routes as CONTRACT B.8. Every POST answers 200, except `POST /sell-more/recalls` (201).

**Leftovers**
- `GET …/leftover` also has `batchNumber`, `siteId`, `siteTimezone`, `unitsPerCarton`, `netWeightKg` (of one product),
  `foodDateType`, `resaleLimits`. Before the listing ends: 409 `LEFTOVER_NOT_READY`.
- `options[]`: show `reasons[0]` when `available` is false. `SAVERS` also has `sites [{ id, name }]` that can sell on Savers.
- `sell-again`: `quantity` is a number of single products **or** `{ format, amount }`. Answers with the new draft, at step 2.
  A whole-lot price is kept only when everything is listed again; the "genuine price" tick is asked again.
- `savers`: `units` are always single products, also for `CARTON` (a multiple of `unitsPerCarton`). Open the Savers form with
  `saversListing` and send `prefillToken` along in `POST /savers/listings`. The units move when that listing is **published**;
  until then they still count as left over. One token makes one listing. Cartons have no `productId`, so their weight is unknown.
- `donate` answers `{ foodListingId }`; the same Idempotency-Key gives the same Connect listing.
- `record` answers with the leftover again.
- Recalled stock, and stock of a listing Saveful removed, can only be recorded.

**Recalls**
- Head office or a site admin (their own sites) sends; `RECALL` in `actions[]` is only given to them. Batch "l 2391" = "L2391".
- `preview` also has `productName`, `batchNumber` (as on the stock), `foodDateLabel`; `saversAffected` is a number of listings.
- Recall also has `initiatedBy`, `result { listingsRemoved, requestsClosed, ordersCancelled, savers: { state: RECALLED|
  NOT_LISTED|PENDING|RETRYING } }` (seller) and per purchase `threadId`, `acknowledgedAt`, `buyerName` (seller only).
  `acknowledged` counts businesses. Seller action `ADD_UPDATE`; buyer actions `ACKNOWLEDGE`, `MESSAGE`.
- Socket: `recall.created` also when a recall is confirmed or updated.
- Admin: `GET /admin/sell-more/recalls?q=`, `GET …/:id`, `POST …/preview`, `POST …`, `POST …/:id/updates`.
- Jobs: `recalls.reminders` (15 min; one reminder after 24 h), `recalls.savers` (5 min; repeats a failed Savers part).

**Savers changes (nothing visible):** optional `prefillToken` when creating a listing; the recall service can be limited to
given listings; `GET /mfc/insights` has an extra `sellMore` block for approved sellers, `savers` is unchanged.
