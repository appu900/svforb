# API handoff: SM0 — Groundwork and billing fix

**Built:** 25 Dec 2026 · **Gate: NOT RUN YET.** All milestones are built first, then tested together (user, 25 Dec 2026).
**Unblocks:** BM0, PM0.

## What changed
- `SELL_MORE_ENABLED` (on when unset since 25 Dec 2026). `false`: every `/sell-more` and `/admin/sell-more` route is 404.
- `/savers/products`, `/savers/taxonomy`, `/savers/modules` and `/admin/organisations/:orgId/{modules,prices,monthly-fee-preview}`
  open when **either** switch is on. Every other Savers route still needs `SAVERS_ENABLED`.
- **Billing:** switching `SELL_MORE` on or off never creates a Stripe item or a charge. The fee preview still shows it.
  The per-site billing opt-in amount no longer includes it, because the subscription doesn't bill it.
- New sites get `marketCode` and `state` on every sign-up path; editing a business site's address updates the state.
- Error codes: CONTRACT §D, `src/modules/sell-more/sell-more.errors.ts`.

## Before release
1. Migration `20270105100000_sell_more_groundwork` (additions only).
2. `npm run sites:backfill-market -- --dry-run`, check the counts, then `-- --apply`.
3. For Basir: organisations that may already have been billed the flat $99 (read only). Refunds are his decision.
```sql
SELECT p."organisationId", o."name", p."stripeProductId", p."createdAt"
FROM "module_billing_products" p JOIN "organisations" o ON o."id" = p."organisationId"
WHERE p."key" LIKE 'org:%:SELL_MORE' ORDER BY p."createdAt";
```
   The next module billing sync removes the Stripe item without a charge or credit.
