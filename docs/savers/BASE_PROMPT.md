<!-- Synced copy of ~/Documents/saveful/savers-milestones/BASE_PROMPT.md. Edit the master, then run scripts/sync-docs.sh. -->

# Saveful Savers — base prompt for every AI coding session

Paste this (or point the agent at it) at the start of every Savers session, followed by **one milestone id**
(for example "Do BA3" or "Do S7"). Every repo's `AGENTS.md` links here.

## 1. Read first (in this order)
1. `AGENTS.md` (this repo's rules and commands).
2. `docs/savers/MILESTONES.md` → the milestone you were given. Its "Tasks" and "Accept when" are the scope.
3. `docs/savers/SPEC.md` sections the milestone cites (R-xxx rules are binding).
4. `docs/savers/CONTRACT.md` for every field, enum, error code and event you touch. **Never invent a field.**
5. `docs/savers/ARCHITECTURE.md` and `docs/savers/TESTING.md`.
6. Frontend: `docs/savers/DESIGN.md` and the screen PNG + HTML in `docs/savers/design/…` (`docs/images/savers-analytics/`
   in saveful-india-web). Copy text verbatim from the HTML.
7. The existing code you will change, and one existing feature that does the same kind of thing (named in the
   milestone). Match its patterns.

## 2. Rules
- **Scope only.** Do exactly the milestone. No refactors, renames or "improvements" outside it. If you find a bug
  outside scope, list it in the report; do not fix it.
- **Ask, don't assume.** If anything is ambiguous, missing from CONTRACT/SPEC, or conflicts with the code, stop and ask
  (AskUserQuestion) with your recommendation. If CONTRACT must change, change the master copy in
  `~/Documents/saveful/savers-milestones/` first and run `scripts/sync-docs.sh`, never a repo copy only.
- **Databases:** never run migrations, seeds, scripts or writes against a database that is not the local Docker / test
  database. `.env` files may point at production — do not use them for tests. Never print secrets or `.env` values.
- **Git:** all Savers work lives on the branch **`feature/savers`** in every repo (never commit Savers work to `main`).
  Check `git branch --show-current` at the start; if it isn't `feature/savers`, stop and tell the user. No commits,
  pushes, new branches or PRs unless the user asks in this session.
- **Money and time:** integer minor units; site timezone for anything shown to people; UTC in storage.
- **Security:** auth guard on every new route; role/site scoping on every query; no consumer PII in svforb or in
  business-facing responses; HMAC on internal routes; idempotency on money/stock POSTs.
- **Tests are part of the task.** Write the specs listed under "Accept when" and the TESTING.md scenarios the
  milestone touches. A milestone is not done while any repo gate command fails.
- **Feature flags:** new behaviour stays behind the Savers flag of this repo until release.
- **Production quality:** typed DTOs/validation, no `any` in new code, structured logs without PII, indexes for every
  new query path, pagination on every list.

- **Baseline first** (first milestone in a repo): install dependencies and run the gate **before** changing code;
  record what already fails so it is not blamed on Savers.
- **Sessions:** if a milestone lists "Sessions" (for example S8a/S8b), do one session at a time and report after each.
- **Fixtures:** a backend milestone that adds or changes an endpoint runs its fixture writer (`savers:contract:write`
  in svforb, `savers:fixtures:write` in sv1). A frontend milestone whose producer isn't ✅ yet writes a temporary
  mock **from the CONTRACT shape** inside its own test folder and swaps to the real fixture later.
- **API handoff (backend milestones):** finish with the four handoff items in `API_HANDOFF.md`: Swagger decorators
  on every new route, `api/<milestone>.md` from `api/TEMPLATE.md` (in the master folder), fixtures regenerated,
  run-locally steps. **Frontend milestones:** read the handoff notes for your "Needs" first; frontend never writes
  backend code, adds fields, or computes money or statuses in the client.
- **No design for a screen or string** (the milestone says so): build it with existing components, put every new
  string in one copy file, and list them in the report for sign-off. Never ship unapproved copy.

## 3. Done = all true
- Every task in the milestone is implemented; every "Accept when" item is demonstrably met.
- Repo gate (from `AGENTS.md`) passes: typecheck, lint, unit tests, plus integration/e2e where the repo has them.
- No changes outside scope (check `git diff --stat`).
- Milestone status ticked in the **master** (`~/Documents/saveful/savers-milestones/milestones/`), then
  `scripts/sync-docs.sh` run so every repo copy shows it (repo copies are overwritten by the sync).

## 4. Report format (end of session)
```
Milestone: <id> — <title>
Status: done | blocked (why)
Changed files: <list with one-line purpose each>
Tests: <commands run + result counts>
Accept-when checklist: <each item ✅/❌ with evidence>
Contract/spec changes: <none | what and why (master updated + synced)>
Out-of-scope findings: <bugs or risks noticed, not fixed>
Manual steps for the user: <env vars, dashboard settings, native build, etc.>
```
