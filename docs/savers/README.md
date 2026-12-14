<!-- Synced copy of ~/Documents/saveful/savers-milestones/README.md. Edit the master, then run scripts/sync-docs.sh. -->

# Saveful Savers — master milestone folder

This folder is the **single source of truth** for building Saveful Savers across all repos. Each repo gets a copy
in `docs/savers/` via `scripts/sync-docs.sh`. Change docs here first, then sync, never the other way round.

## What Savers is (one paragraph)
Restaurants and food businesses list surplus food (Saver Bags and Saver Items) in **Saveful for Business**
(svforb backend + Saveful-Business app + Saveful-enterPrise portal). Consumers find, pay for and collect it in the
**Saveful app** (saveful-app → sv1 backend, which proxies to svforb over signed HMAC calls and receives events back).
Payments use Stripe Connect: the customer pays Saveful, and the business is paid when the food is collected, minus a 20%
commission (AU). Saveful donates 10% of its commission to Thankful for Farmers. Saveful admins see marketplace analytics in
saveful-india-web (D04).

## Files
| File | Purpose |
|---|---|
| `explainer/index.html` | Visual developer guide with diagrams (open in a browser; also at docs/savers/explainer/ in each repo) |
| `SPEC.md` | Business rules (R-xxx ids), statuses, money, definitions, open decisions D1–D14 |
| `ARCHITECTURE.md` | System design, data model, HMAC, Stripe Connect, flows, deep links |
| `CONTRACT.md` | Every API, event, error code: binding for all repos |
| `DESIGN.md` | Colour tokens, typography, components, screen → repo index |
| `TESTING.md` | Gates per repo, Docker, fixtures, mandatory scenarios E1–E20 |
| `QA.md` | Manual release walk |
| `DEPLOYMENT.md` | Rollout order, env var names, shared secret pairs, Stripe setup, alerts |
| `BASE_PROMPT.md` | Rules every AI/engineer session follows |
| `TRACEABILITY.md` | Screen / brief section → spec → milestone |
| `NEEDS_FROM_OTHERS.md` | Every external input (keys, accounts, decisions, copy, art) and the milestone it blocks |
| `milestones/1-svforb.md` | S0–S16 (Basir); S16 = module billing per client answers |
| `milestones/2-saveful-business.md` | BA0–BA10 (frontend team) |
| `milestones/3-saveful-enterprise.md` | PF0–PF6: portal screens (frontend only; its svforb endpoints PB1–PB3 are in `1-svforb.md`) |
| `API_HANDOFF.md` · `api/` | How each backend milestone is handed to frontend: Swagger + `api/<id>.md` note + fixtures; handoff map |
| `milestones/4-sv1.md` | V0–V8 (Basir) |
| `milestones/5-saveful-app.md` | A0–A10 (frontend team) |
| `milestones/6-saveful-india-web.md` | W0–W4 (D04 only: no business analytics) |
| `milestones/7-sell-more-later.md` | Outline only, not in this build |
| `contracts/fixtures/` | Shared JSON fixtures (HMAC vector, internal API, events, analytics) used by contract tests in svforb, sv1, india-web |
| `scripts/sync-docs.sh` | Copies docs into each repo's `docs/savers/` |

## Build order (agreed)
```
1. svforb S0–S16 + PB1–PB3  (Basir: ALL svforb backend, incl. portal endpoints; API handoff after each)
   Saveful-enterPrise PF0–PF6  (frontend only: screens + connect; starts with PF0, then follows the handoffs)
2. Saveful-Business BA0–BA10   (starts after S5; consumer orders via `npm run savers:dev-fixtures`)
3. sv1 V0–V8            (Basir; after S6)
4. saveful-app A0–A10   (after V1; native build in A0)
5. saveful-india-web W0–W4 (after S13 task 6 + V4)
```
## Branching (agreed)
- **One branch per repo: `feature/savers`.** Every Savers milestone, docs included, is committed there
  (`feat(savers): S0 …`). Nothing Savers-related goes to `main` directly. (`docs/savers-milestones` is the old docs-only
  branch, superseded by `feature/savers`.)
- Keep it current: merge `main` → `feature/savers` regularly (at least weekly and before each QA milestone), so the
  final merge is small.
- **Merge `feature/savers` → `main` only when that repo's testing is done**: its QA milestone (svforb S15, sv1 V8,
  Saveful-Business BA10, saveful-app A10, Saveful-enterPrise PF6, saveful-india-web W4) is ✅ and Basir approves.
  Merge in the DEPLOYMENT.md rollout order (svforb → sv1 → portal + business app → consumer app → india-web), through a
  pull request. Savers stays behind its feature flag after the merge until launch.

The earliest point for an end-to-end demo: S8 + V4 + A6 (buy → swipe → business sees it live).

## How to run a milestone (any repo)
1. Open the repo; the agent reads `AGENTS.md` → `docs/savers/BASE_PROMPT.md`.
2. Say: "Do <milestone id>". One milestone per session/PR.
3. Review the report (BASE_PROMPT §4), run the gate, tick the status here, then run `scripts/sync-docs.sh`.

## Decisions taken (from Basir's answers)
svforb owns listings, orders, payments; sv1 is a BFF over HMAC with outbox events. Stripe Connect Express, separate
charges and transfers, payout on collection/no-show. All backend (svforb + sv1) is Basir's; frontend teams build screens and connect via API handoffs (`API_HANDOFF.md`). Scope: Savers +
7 shared foundations; Sell More later. Analytics D04 uses a svforb internal analytics API + Mongo engagement. My Savings =
new C13 screen in Track. Docs: master folder + per-repo copies; AGENTS.md + CLAUDE.md pointer per repo.

## Defaults chosen (change by telling Basir)
Savers menu in Business + Enterprise portal sidebars and the site workspace; live portal green `#2D5F4F` (not the
design's `#2C5545`); fonts not copied (identical files already in every frontend); Saveful-Business `.gitignore`
changed so `docs/savers/` is tracked; saveful-app `.easignore` excludes `/docs`; Tips moves off the tab bar when Savers
is on, opened from the Tips row on the Feed home (D9); order refs `SV-XXXXXX` (D10); one listing per checkout (D11);
module billing per client answers, opt-in (D12, S16); verified consumer = existing OTP sign-up (D13).
