# svforb — agent guide

Saveful for Business backend: NestJS 11, Prisma 7 (`@prisma/adapter-pg`), PostgreSQL + PostGIS, BullMQ/ioredis,
Stripe, firebase-admin, socket.io. API prefix `/api/v1` (prod `https://s4b.saveful.app/api/v1`).
Serves the Saveful-Business app, the Saveful-enterPrise portal, sv1 (internal HMAC API) and saveful-india-web (analytics API).

## Current work: Sell More
- Business-to-business marketplace. Everything is in `docs/savers/sell-more/`: start with `README.md` and `BASE_PROMPT.md`,
  then your milestone in `MILESTONES.md` (SM0–SM12, SG1). `CONTRACT.md` is binding; it is the same in the three repos.
- **Branch: `main`** (user, 25 Dec 2026), hidden behind its own switch. Message `feat(sell-more): <milestone id> <title>`.
- Savers screens and behaviour must not change, except where the milestone says so.

## Saveful Savers
- **Branch: `main`** since 25 Dec 2026 (user's decision; `feature/savers` is merged and no longer used). Message
  `feat(savers): <milestone id> <title>` or `fix(savers): …`. Savers stays hidden behind its flag until launch.
- Start every Savers session with `docs/savers/BASE_PROMPT.md`, then the milestone you were given in
  `docs/savers/MILESTONES.md` (S0–S16 + PB1–PB3, the portal endpoints). All svforb backend is Basir's.
  Every milestone ends with an API handoff for the frontend teams (`docs/savers/API_HANDOFF.md`): Swagger
  decorators, `api/<milestone>.md` in the master folder, fixtures regenerated.
- Binding docs: `docs/savers/SPEC.md`, `ARCHITECTURE.md`, `CONTRACT.md`, `TESTING.md`. Never invent API fields.
- Master copies live in `~/Documents/saveful/savers-milestones/` — edit there, then run its `scripts/sync-docs.sh`.
- Sell More has its own folder and milestones (above). Never mix the two in one milestone.

## Commands (gate before saying a task is done)
```bash
docker compose up -d                 # postgis + postgres-test (5433) + redis (after S0)
npx tsc --noEmit                     # typecheck
npm run lint                         # NOTE: runs eslint --fix — review the diff it makes
npm test                             # unit specs
npm run test:savers:int              # integration specs against the local test DB (after S0)
npm run test:savers:e2e              # e2e (after S0)
npm run migrations:check             # every migration since Savers is additive (no data loss; old build keeps working)
```

## Rules
- **Never** run `prisma migrate`, seeds or scripts against a database other than local Docker / test. `.env` may point
  at production. Never print `.env` values or secrets.
- Additive migrations only (no destructive changes to existing tables); every new query path gets an index.
  `npm run migrations:check` enforces it: no DROP / RENAME / type change / SET NOT NULL / UPDATE / DELETE on existing
  tables, no NOT NULL column without a DEFAULT. A hand-reviewed exception goes into its REVIEWED list with the reason.
- Money in integer minor units; times stored UTC, shown in the site timezone.
- Sell More code goes under `src/modules/sell-more/`. New Savers modules under `src/modules/savers/`, `src/modules/marketplace-core/`, `src/modules/payments/`,
  `src/modules/internal-api/`, `src/modules/outbox/` (ARCHITECTURE §2). Follow existing feature patterns
  (`consolidated`, `make-food-count`): guards, DTOs with class-validator, http-cache domains, audit.
- Existing features (Connect, MFC, Consolidated, enterprise, billing) must keep working; no refactors outside scope.
- No commits, pushes or branches unless the user asks. Ask (with a recommendation) when anything is unclear.
