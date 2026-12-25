# API handoff: SM2 — Verification, roles and setup

**Built:** 25 Dec 2026 · **Gate: NOT RUN YET.** · **Unblocks:** BM1, PM2, PM4.

## Business
`GET|PUT /sell-more/setup`, `POST /sell-more/setup/submit` 🔑, `POST /sell-more/payment-method/setup`,
`GET /sell-more/payment-method`, `GET /sell-more/members`, `PUT /sell-more/members/:userId`: as CONTRACT B.1.
- `setup` also returns `contactName, contactPhone, contactEmail, abn, foodRegistrations[]` so the form can be filled in
  (null or `[]` for people who are not head office).
- `actions`: `EDIT_SETUP`, `SUBMIT_SETUP`, `MANAGE_MEMBERS`, `SAVE_CARD`.
- `sites[].missing`: `STATE`, `MARKET`, `LOCATION`, `FOOD_REGISTRATION`.
- `blockers` are error codes (`SELL_MORE_CARD_REQUIRED`…): what still stops **publishing**.
- Submitting doesn't need the card; publishing does. Submitting again accepts a new version of the terms.
- `payment-method` answers JSON `null` when there is no card.

## Saveful admin (each POST needs `reason`)
`GET /admin/sell-more/businesses?status=&q=&page=` (+ `counts` per status), `GET …/:orgId`,
`POST …/:orgId/approve|reject|suspend|unsuspend` → the business.
- `actions`: `APPROVE`, `REJECT`, `SUSPEND`, `UNSUSPEND`. A decision that no longer fits is 409 `SELL_MORE_WRONG_STATUS`.

## Decisions to know about
1. **Approving a seller switches the Sell More module on.** Only enterprises have a page for switching modules, so other
   businesses had no way to do it.
2. A buyer that later wants to sell stays approved for buying while Saveful checks the selling part.
3. Changing the ABN (here or in Savers) or an enterprise's name puts an approved business back to `PENDING`.
