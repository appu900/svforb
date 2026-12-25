# API handoff: SM8 — Charging

**Built:** 25 Dec 2026 · **Gate: NOT RUN YET.** The Stripe test-mode run (pay, decline, retry, credit) is still to do and
belongs here. · **Unblocks:** BM6, PM3, launch.

- `GET /sell-more/fees?month=` as CONTRACT B.7, plus `salesMinor`, `closed` (month-end done), `blocked`, `card.brand`.
  For the running month the top-up is what it would be today.
- `GET /sell-more/fees/charges?month=&page=` rows also have `description`, `orderId`, `currency`, `createdAt`, `paidAt`.
  A credit is its own row with negative amounts.
- `POST /sell-more/fees/pay-now` answers 200 with the fees. If the card is refused again, `overdueMinor` is still above 0.
- Admin: `GET /admin/sell-more/charges?status=&q=`, `POST …/:id/retry|waive { reason }`, `…/credit { reason, amountMinor? }`
  (without tax). Rows have `actions[]`: `RETRY`, `WAIVE`, `CREDIT`, and `failureReason`, `attempts`, `creditedMinor`.
- Socket: `charge.changed {}` to the seller.

**How it charges.** One row per fee (`dedupeKey`), one Stripe invoice per row with the same key in its metadata. The invoice id
is saved before the card is used, and every try reads the invoice first. Failed: again 1, 3 and 7 days after the first
failure, then listings pause. Jobs: `fees.collect` (1 min), `fees.month-end` (hourly, catches up 3 months), `fees.check`
(daily; a difference logs `SELL_MORE_INVOICE_MISMATCH`).

**Stripe set-up for the deploy guide:** add `invoice.paid`, `invoice.payment_failed`, `invoice.voided` to the **payments**
webhook endpoint; Saveful's ABN and address on the account's invoice template; tax rates are made by the code.
Plan billing ignores these invoices (`metadata.source = saveful-sell-more`).
