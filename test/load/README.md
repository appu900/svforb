# Savers load test (S15) — local test stack only

Never point this at production or staging data: the seeder refuses any database other than the local Docker test DB
(`localhost:5433/*_test`), and the k6 script signs with the test-only HMAC key from `.env.test`.

```bash
docker compose up -d                                  # postgis test DB (5433) + redis
npm run build
npm run savers:load-fixtures                          # 50 LIVE listings × 2 units → test/load/fixtures.json

# Start the API on the test stack from a folder with no .env, so nothing from the real .env is read.
# The pg pool looks for src/infra/prisma/ca.pem relative to the cwd, and boot needs (dummy) AWS values:
RUN=$(mktemp -d) && mkdir -p "$RUN/src/infra/prisma" && ln -s "$PWD/src/infra/prisma/ca.pem" "$RUN/src/infra/prisma/ca.pem"
(cd "$RUN" && npx dotenv -e "$OLDPWD/.env.test" -- env PORT=3999 PAYMENTS_PROVIDER=fake SAVERS_ENABLED=true \
  AWS_REGION=ap-southeast-2 AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test \
  node "$OLDPWD/dist/src/main.js") &

k6 run -e BASE_URL=http://localhost:3999 test/load/savers-checkout.js
npm run savers:load-fixtures -- --verify              # oversold=0, unitsTaken ≤ 100
```

Pass: every request 201 or 409 `SAVERS_INSUFFICIENT_STOCK`, `server_errors` 0, `p(95)` of checkout < 800 ms,
`--verify` prints `oversold=0`. Redeem concurrency (one COLLECTED out of 10 parallel redeems) is covered by E4 in
`test/savers/s8-collections.e2e-spec.ts`.

macOS note: the default listen backlog (`kern.ipc.somaxconn` 128) resets connections when 200 VUs connect at once; the
script warms up one keep-alive connection per VU (`GET /health`) and then starts checkout together at `startAt`.

Last run (2026-12-14, MacBook, test DB under amd64 emulation): 200 VUs → 93 reserved, 107 `409` sold out, 0 other,
0 5xx, p95 checkout 504 ms; `--verify` oversold=0 (93 units of 100 taken, 93 orders).

## Sell More (SM12)

Same local stack, with `SELL_MORE_ENABLED=true` added to the start command:

```bash
npm run sell-more:load-fixtures                       # empties the test DB; 101 listings, 50 buyers → test/load/sell-more.json
k6 run -e BASE_URL=http://localhost:3999 test/load/sell-more-market.js
npm run sell-more:load-fixtures -- --verify           # orders=20, no stock problems
```

200 people search for a minute; after 25 seconds 50 businesses each try to buy 40 of the same 800 cartons, so 20 get them.

Last run: not run yet.
