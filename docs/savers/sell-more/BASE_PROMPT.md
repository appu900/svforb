# Sell More: rules for every session

Say one milestone id ("Do SM3"). This file replaces `../BASE_PROMPT.md` for Sell More work and for SG1–SG3.
The older Savers docs still say "work on `feature/savers`". That rule ended on 25 Dec 2026: work on `main`.

## 1. Read first
1. This repo's `AGENTS.md`.
2. `MILESTONES.md` → your milestone. "Tasks" and "Accept when" are the scope.
3. `SPEC.md`: the `R-SM-…` rules it names are binding.
4. `CONTRACT.md` for every field, enum, error code and event you touch. **Never invent a field.**
5. `TESTING.md`: quality bar and the scenarios your milestone owns.
6. Screens: `DESIGN.md`, then the picture **and** the HTML of each screen. Copy wording exactly.
7. The existing code named in the milestone. Match its patterns.
8. Frontend: `api/SMx.md` for every milestone under "Needs".

Before changing anything: `git status` is clean, the branch is `main`, and the repo's gate has been run once so old
failures are known.

## 2. Rules
- **Scope only.** No refactors or extra features. List other bugs in the report, do not fix them.
- **Ask when unclear**, with a recommendation. Client questions have defaults in `CLIENT_QUESTIONS.md`: use the default.
- **Savers must not change.** Its tests stay green, and with the Sell More switch off nothing looks or behaves
  differently. Changing a shared component means adding an option whose default is today's look.
- **Contract changes** go into `CONTRACT.md` in all three repos in the same change.
- **Databases:** only the local test database. `.env` may point at production: never use it for migrations, seeds or
  tests, and never print its values.
- **Migrations** add only, and sort after the newest existing folder (some are dated into 2027).
- **Money** is whole cents, calculated by the server only. **Time** is stored in UTC, shown in the site's time zone,
  and every deadline is decided by the server.
- **Security:** every query is limited to the caller's organisation and sites; out of reach is 404. Stock, money and
  status changes lock the row, check the current state and accept an `Idempotency-Key`.
- **Hidden sellers stay hidden** (R-SM-MKT-04) in every response, notification, file name and log a buyer can see.
- **Wording:** design text exactly. New text goes in one copy file marked `[DRAFT]` and is listed in the report.
- **Git:** no commit, push or new branch unless the user asks. Message: `feat(sell-more): <id> <title>`.

## 3. Done means
- Every task is built and every "Accept when" line has a test or a picture as proof.
- The quality bar in `TESTING.md` §1 is met, including states, abuse cases and side-by-side screens.
- The gate passes, a code review was run and its real findings are fixed.
- Backend: handoff written (`api/SMx.md` from `../api/TEMPLATE.md`, Swagger, fixtures) and copied to the other repos.
- Status ticked in `MILESTONES.md` and `README.md`.

## 4. Report
```
Milestone: <id> <title>
Status: done | blocked (why)
Changed files: <file: purpose>
Tests: <commands and counts>
Accept when: <each line ✅/❌ with proof>
Design check: <screen: matches | differences and why>
Contract changes: <none | what>
Draft wording to approve: <list>
Problems seen, not fixed: <list>
You need to do: <env values, deploy, Stripe, device checks>
```
