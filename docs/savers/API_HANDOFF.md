<!-- Synced copy of ~/Documents/saveful/savers-milestones/API_HANDOFF.md. Edit the master, then run scripts/sync-docs.sh. -->

# API handoff: how backend work reaches the frontend teams

> ## Live API — svforb is done and deployed (2026-12-14)
> All Saveful Savers backend in svforb (S0–S16, PB1–PB3) is built, tested and **live in Stripe test mode**.
> Build straight against it — you do not need to run svforb locally.
>
> | What | Where |
> |---|---|
> | API base URL | `https://s4b.saveful.app/api/v1` |
> | Swagger (try calls in the browser, "Authorize" with your JWT) | `https://s4b.saveful.app/api/docs` |
> | OpenAPI JSON (Postman import, type generation) | `https://s4b.saveful.app/api/docs/openapi.json` |
> | Per-endpoint handoff notes (request, response, errors → what the screen shows) | `docs/savers/api/<milestone>.md` |
> | Response fixtures for mocks/tests | `docs/savers/contracts/fixtures/` |
> | Field contract and error codes | `docs/savers/CONTRACT.md` (§I error codes) |
>
> **Rules while testing:** this is the production server and database with Stripe in **test mode** (no real money).
> Use only the test organisation and logins Basir gives you; never create data in a real customer's organisation.
> Stripe test card `4242 4242 4242 4242` (any future date, any CVC); decline card `4000 0000 0000 9995`;
> payout onboarding test bank BSB `110000`, account `000123456`. Found an API bug? Send Basir the request, the
> response body and the time.

**Who does what (decision Dec 2026)**
- **Basir builds all backend:** svforb S0–S16 + PB1–PB3 (portal endpoints) and sv1 V0–V8.
- **Frontend teams build screens and connect them:** Saveful-Business (BA), Saveful-enterPrise (PF), saveful-app (A),
  saveful-india-web (W). They never write svforb or sv1 code.
- The bridge between the two is an **API handoff**, delivered at the end of every backend milestone.

## 1. What a handoff contains (all four, every time)
1. **Swagger** updated in the backend repo. Every new route has `@ApiTags('savers-…')`, `@ApiOperation({ summary })`,
   DTOs with `@ApiProperty` (example values), `@ApiResponse` for each error code, and auth (`@ApiBearerAuth`).
   Local: svforb `http://localhost:3000/api/docs` (JSON `/api/docs/openapi.json`); sv1 its existing Swagger setup
   (`src/swagger.setup.ts`).
2. **Handoff note** `api/<milestone>.md` in the master folder (copy `api/TEMPLATE.md`). It lists, for each endpoint:
   method + path, who may call it, request example, response example (copied from the fixture), every error code and
   **what the screen should show**, and for events/sockets what arrives and when. It also says which screens it unblocks
   and anything not ready yet.
3. **Fixtures** regenerated from real responses: svforb `npm run savers:contract:write`, sv1
   `npm run savers:fixtures:write` → `contracts/fixtures/{business,admin,consumer,internal}/`. Frontend MSW tests use
   these files.
4. **Run-it-locally steps:** the dev fixture command (`npm run savers:dev-fixtures`), test users (ORG_ADMIN,
   enterprise SUPER_ADMIN, SITE_ADMIN, STAFF, PLATFORM_ADMIN, consumer) and their roles. Never real credentials or
   `.env` values.

Then: tick the milestone ✅, run `scripts/sync-docs.sh` (copies `api/` into every repo's `docs/savers/api/`), and
tell the teams in the handoff list below.

## 2. Rules
- **CONTRACT.md is the promise; the handoff is the proof.** If the built API differs from CONTRACT, fix the code or
  update CONTRACT first (master + sync). Never hand over an API that differs from CONTRACT.
- A frontend team may start before the handoff using mocks written from CONTRACT, then swap to the fixtures.
- Questions from frontend go to Basir; frontend never adds a field, sums money or derives a status in the client.
- A handoff is only done when the backend gate passed (see the milestone's "Accept when").

## 3. Handoff map: which backend milestone unblocks which screens

| Backend milestone (Basir) | API for | Unblocks frontend milestones |
|---|---|---|
| S2 + **PB3** | modules, prices, monthly fee preview | PF3, PF5 |
| S3 | My Products, taxonomy | BA2 |
| S4 | activation, Stripe Connect onboarding, business saved card | BA1, PF2 (activation, backup card) |
| S5 | create / manage listings | BA3, BA4, PF2 |
| S6 + V1 | discovery, offers, favourites, locations | A1, A2, A3 |
| S7 + V2 | checkout, payment status, orders, saved cards | A4, A5 |
| S8 + V4 | collections, codes, swipe, live socket, My Kitchen | BA5, A6, PF2 (collections) |
| S9 | cancellations, refunds, close for today | BA4, A5 (cancel), PF2 |
| S10 + V5 | gifts, nominees, ratings, issues | A7, A5 (issue) |
| S11 | leftovers, donate, issues, recalls | BA6, PF2, PF4 (recall) |
| S12 + **PB1** | insights, payments, D-tab data, CSV, product import | BA7, PF1, PF2 (import) |
| S13 + **PB2** | admin menu, market settings, statements | PF4, PF1 (statements) |
| S13 task 6 | D04 analytics API (`/internal/analytics/savers/*`) | W1 → W2 (india-web's own API routes call it) |
| S14 | recurring, bulk, site defaults, notification prefs | BA8, BA9, PF2 |
| V3, V6 | push notifications, nearby alerts | A9 |
| V7 | My Savings, funnel, account deletion, deep links | A8, A9 |
| S16 | billing model, billing codes, past-due | PF5 (billing fields) |
| S15, V8 | final OpenAPI, contract check | BA10, A10, PF6, W4 |

India-web note: W1's Next.js API routes stay with the india-web team (they read svforb's D04 analytics API and the
shared Mongo, and are tiny). Their input is the **S13 task 6** handoff.
