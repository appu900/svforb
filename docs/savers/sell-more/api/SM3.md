# API handoff: SM3 — Inventory

**Built:** 25 Dec 2026 · **Gate: NOT RUN YET.** · **Unblocks:** BM2, PM2.

Routes and shapes as CONTRACT B.2. Points to know:
- Lot `actions`: `EDIT`, `DELETE`, `CREATE_LISTING`, `RECALL`. `netWeightKg` is the weight of the **whole lot**; the weight of
  one product is `product.netWeightKg`.
- Quantity: send any mix of `pallets`, `cartons`, `units`. On `PATCH`, sending one of them replaces the whole quantity.
- Once listed, only quantity, location and documents change (409 `SELL_MORE_LOT_IN_USE`).
- `POST /sell-more/documents` also takes `kind` (`SPEC_SHEET`, `FOOD_SAFETY`, `LAB_TEST`, `PHOTO`, `OTHER`). `PUT` the file to
  `uploadUrl` with exactly the returned `headers`, then call `…/complete`. File names are replaced by the kind's label.
- `documentIds` on `PATCH` is the full list; what is left out is removed.
- Product details (B04C) now show Sell More stock: `onHandUnits` is filled when the product has lots, even without tracked
  stock. Savers listings are not limited by it.

S3: files live under `sell-more/uploads/` (before checking) and `sell-more/files/`. These two prefixes must **not** be public,
and the bucket's CORS must allow `PUT` from the portal.
