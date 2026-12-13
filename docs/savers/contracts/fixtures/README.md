# Contract fixtures (shared by svforb, sv1, saveful-india-web, frontends)

| Folder | Producer (writes/updates) | Consumers (tests read) |
|---|---|---|
| `hmac.json` | master (fixed test vector) | svforb `InternalHmacGuard` spec, sv1 `SvforbClient` + events guard specs, india-web `svforbClient` test |
| `internal/` | svforb S7 (checkout, payment-status, payment-methods), S10 (orders, invites) via `npm run savers:contract:write` | sv1 nock mocks (V1, V2, V5) |
| `events/` | svforb S6–S11 outbox specs (one file per event type, CONTRACT §F) | sv1 event handler specs (V3, V4) |
| `business/` | svforb S5 (listings, products), S6 (activation), S8 (collections), S12 (insights, payments), PB1 (D-tabs) | Saveful-Business BA1–BA7 tests, Saveful-enterPrise PF1–PF4 (MSW) |
| `sv1/` | sv1 V2 (first §G responses), updated in V5/V7/V8 (`npm run savers:fixtures:write`) | saveful-app helper tests (A1+) |
| `analytics/` | svforb S13 task 6 (CONTRACT §D) | saveful-india-web W1/W2 |

Until a producer milestone is ✅, a consumer milestone writes its own temporary mock **from the CONTRACT shape**, in
its test folder (never in this folder), and replaces it once the real fixture lands.

Rules: fixtures are generated from real responses in tests (never hand-edited, except `hmac.json` and the seed examples
here); any shape change goes through CONTRACT.md first; `scripts/sync-docs.sh` copies this folder to every repo's
`docs/savers/contracts/fixtures/`. The current files are seed examples copied from CONTRACT.md.
