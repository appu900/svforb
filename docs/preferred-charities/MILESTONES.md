# Preferred Charities — Backend milestones (svforb)

Product rules: `SPEC.md` (this folder; v2, built from the client brief). Prompts: `PROMPTS.md`, each of
which starts with `BASE_PROMPT.md`. Testing: `QA.md` §1.

**Build order across repos:** backend B1→B8 → enterprise web E1→E5 → mobile app A1→A6. The web and
app consume SPEC §9. If the contract must change, update SPEC in **all three repos** first.

## Status
| # | Milestone | Brief coverage | Depends on | Status |
|---|---|---|---|---|
| B1 | Schema, migration, chilled-food field | §5 data, X9 | — | ✅ Additive migration written (not applied); chilled-food GET/PUT + site switch; specs |
| B2 | Eligibility + charity options (picker) | BR1, BR2, BR12, S2, AC2 | B1 | ✅ PostGIS eligibility from the point; radius = Site → prefs → 50 km; no suspension field exists |
| B3 | Configure & invite, edits, remember | BR3, BR4, BR10, BR11, BR12, BR13, X6, X8, AC4, AC9, AC12 | B2 | ✅ Schedule/occurrence/series edits, rounds, remember, heads-up lock; specs |
| B4 | Charity replies | BR5, BR6, BR8 (all declined), BR9, AC5, AC7 | B3 | ✅ List/detail/accept/decline/withdraw with row lock + unique backstop; specs |
| B5 | Fallback, reminders, eligibility sweep, offer-now | BR7, BR8 (host), US5, X7, §8, AC6, AC8 | B4 | ✅ Sweep steps + offer-to-everyone + publish-while-waiting fallback; specs |
| B6 | Exclusive publish, host release, claim reminders, decliner hiding | X1, X2, X3, BR6 | B5 | ✅ Exclusive with exclusiveUntil null, host/withdraw release, X2 reminders, X3 in 4 paths; specs |
| B7 | Views: dashboard, list, overdue, invitations, Updates | US4, X4, X5, AC11 | B6 | ✅ Dashboard/list/schedule/group fields, X4 overdue, X5 phone; app+web Updates read the list |
| B8 | Hardening: e2e, contract, OpenAPI, QA | AC1–AC12 end to end | B7 | 🟡 e2e scenarios + contract check written (contract passes); e2e, OpenAPI regen and QA §1 walk wait for a confirmed DB/server |

Tick ☐ → ✅ with a one-line note when a milestone is accepted.

---

## B1 — Schema, migration, chilled-food field
- All enums, fields and the `ConsolidatedCharityInvitation` model exactly as in SPEC §5, plus
  `Site.acceptsChilledFood`.
- A hand-written **additive** migration. `prisma validate`/`generate` pass.
- `docs/preferred-charities/DEPLOYMENT.md` covers the migration name, that it is additive, the rollback SQL and the deploy order.
- The X9 setting (SPEC §9.6):
  - The existing charity site update DTO/service accepts `acceptsChilledFood`, and the charity site GET returns it.
  - New `GET` and `PUT /consolidated/charity/chilled-food`: the pending sites the caller can edit, and a bulk save that rejects other sites with `PC_NOT_YOUR_SITE`. Audited.
  - Unit specs cover pending filtering (only editable charity sites with null), bulk save, the permission check, and non-charity users getting `[]`.
- **Accept when:** build, lint and tests pass. Existing rows default to `ANY_NEARBY`. No DB touched without confirmation.

## B2 — Eligibility + charity options
- A pure, tested **eligibility** module:
  - `charityRadiusKm(site, prefs)` (BR1 resolution; confirm which field the charity app edits).
  - `isEligible(...)` with reasons `OUT_OF_RANGE | INACTIVE | NOT_A_CHARITY | NOT_FOUND` (BR1, BR2). Find the real suspension/approval fields, or ask.
  - A batch SQL `eligibleCharitySites(point, {q?, siteIds?})` computing distance from the **collection point**.
- `GET /consolidated/groups/:groupId/charity-options` exactly as in SPEC §9.1: `eligibleCount`, both lists sorted by distance, "Collected from you before" = a completed collection from **any site in the group**, `q` within eligible charities, and the `selected` re-check.
- BR13 permission (schedule permission).
- **Accept when:** specs cover radius resolution, every ineligible reason, boundary distance (= radius is eligible), dedupe between lists, sorting, `q`, `selected`, non-manager 403, foreign point 404.

## B3 — Configure & invite, edits, remember
- DTO fields on schedule create/update and collection PATCH. Validation covers BR3, one site per org, and BR1/BR2 (`PC_CHARITY_NOT_ELIGIBLE` with `siteIds`), plus `PC_CHARITIES_REQUIRED`.
- `rememberForGroup` semantics (SPEC §9.2, §13.11).
- Invitations are created **in the same transaction** as the collection: the one-off create path and the sweep `generate` step (BR4, AC12), with eligibility re-checked at generate. Pushes go after commit, with no general alert (AC4).
- A pure `preferredEditPolicy(stage, change)` implements SPEC §6.4. Edits:
  - Add/remove charity (`REMOVED`).
  - Switch to any nearby (BR11, `SWITCHED_TO_ANY`, notify).
  - **BR10** date/window/point change: bump `invitationRound`, close `PENDING`/`ACCEPTED` as `REISSUED`, re-check eligibility, create new `PENDING` for non-declined eligible charities, return `removedCharities`, push the new round (AC9).
  - Series edits per §6.4.
- Cancel collection → `CANCELLED` + notify.
- X8: heads-up blocked while `WAITING`/`ACCEPTED`.
- Notifier methods for `PICKUP_INVITATION` and `PICKUP_INVITATION_CANCELLED`, with SPEC §11 copy.
- A shared pure `deriveOfferStage()` (SPEC §6.2) in `services/consolidated-preferred.ts`.
- **Accept when:** specs exist for every validation code, create/generate (no duplicates), no heads-up/alert, every row of the edit policy table, BR10 round reissue (accepted reset included), BR11, remember on/off, cancel, and `deriveOfferStage` table-driven.

## B4 — Charity replies
- `/consolidated/charity/invitations` list/detail/accept/decline/withdraw (SPEC §9.5). Authorisation is by charity site/org access (`PC_NOT_YOUR_INVITATION`).
- **Accept** (BR5):
  - Lock the collection row in a transaction; `acceptedInvitationId @unique` is the backstop (catch P2002 → 409).
  - Others close as `ANOTHER_ACCEPTED` and get pushes; the host gets a push.
  - The 409 body carries `reason` and `listingId?` (edge cases in §8).
- **Decline**: the last decline (none `PENDING`/`ACCEPTED` left) → fallback `ALL_DECLINED` (BR8, AC7). Otherwise send a host push.
- **Withdraw** (BR9): a pure `withdrawOutcome({ published, pastListBy, reinvitable })` returns `REINVITE | FALLBACK | RELEASE`. Re-invite reopens `ANOTHER_ACCEPTED` invitations of the current round. RELEASE leaves a named hook for B6.
- Detail payload per §9.5: no outlet names; `hostName`, `siteCount`, `otherCharitiesAsked`, `replacedByInvitationId`, and the `can*` flags.
- Audit rows for every reply.
- **Accept when:** specs exist for accept (incl. after accept → 409 `ANOTHER_ACCEPTED`, after fallback → 409 `OPENED_TO_ALL` + listingId), decline paths, `withdrawOutcome` table-driven, re-invite, 403, list filters and `pendingCount`.

## B5 — Fallback, reminders, eligibility sweep, offer-now
- A shared idempotent `openToAll(tx, collectionId, reason)` closes `PENDING` as `OPENED_TO_ALL`. It sends the host push except for `HOST_OFFERED`.
- New sweep steps (SPEC §10): `preferredEligibility`, `preferredReminder` (X7 constants in `consolidated.constants.ts`), `preferredFallback` (BR7, AC6).
- `POST /collections/:id/offer-to-everyone` (BR8, AC8).
- Publish while `WAITING` → fallback first (§9.7). Reopen never reverts.
- **Accept when:** every sweep step selects only eligible rows, is idempotent (a second run sends no push) and is covered by specs; offer-now is covered in each stage; reminder timing boundaries (exactly 24 h, list-by < 24 h away → no reminder) are tested; eligibility loss of the accepted charity → re-invite / `NONE_ELIGIBLE`.

## B6 — Exclusive publish, host release, claim reminders, decliner hiding
- **Publish** with `ACCEPTED`: an exclusive listing that **never lapses by time** (X1), no nearby alert, and `PICKUP_INVITATION_READY` (claim reminder 1).
- **`releaseExclusive(collectionId, reason)`**:
  - Reason is `HOST_OFFERED` (host) or `CHARITY_WITHDREW` (BR9 withdraw).
  - Uses the Connections release mechanics, idempotent through `exclusiveReleasedAt`.
  - Sets `OPENED_TO_ALL`, sends the nearby alert minus decliners, and pushes to the host and charity.
  - Fills the B4 hook.
- **Triggers**: only `POST /collections/:id/release` (host) and a withdrawal. **There is no time-based auto release.**
- **X2 reminders**: sweep steps `exclusiveClaimReminder` (30 min before pickup start → charity) and `exclusiveUnclaimedAlert` (at pickup start → host). Each is stamp-guarded and sent once.
- **X3 decliner hiding**: one shared where/SQL fragment, applied in nearby listings, listing detail (404), the new-listing alert recipients and `POST /claims` (403).
- **Accept when:**
  - The `ANY_NEARBY` publish path is unchanged (regression spec).
  - The exclusive listing stays exclusive past `pickupStartAt` (no lapse), is hidden from and unclaimable by others, and the accepted charity can claim.
  - The host release and the withdraw release work and are idempotent.
  - Each reminder fires once, at the right time, and only while unclaimed.
  - No sweep step ever releases.
  - Decliners are hidden everywhere, and non-declined preferred charities can claim after release.

## B7 — Views
- Dashboard: `collectorMode`, `preferredStatus`, `offer`, `invitations` (current round), `acceptedCharity`, `claim.charitySiteId/charityPhone` (X5 privacy).
- List: `charitySummary`, loaded with one query per page (no N+1).
- X4 overdue where-builder (pure + spec); Active excludes overdue.
- Group/schedule `preferredCharities`.
- Updates: make sure host and charity Updates can be derived. The charity list is `GET /charity/invitations?status=all`. For the host, check what the app's `ConsolidatedUpdatesSection` and the web `BusinessUpdatesView` read, and add `charitySummary` there if they use a different endpoint.
- **Accept when:** specs exist for each stage's payload, the phone privacy rule, summary counts and the overdue predicate. The report includes sample JSON for the dashboard (WAITING, ACCEPTED, EXCLUSIVE), a list item, an invitation detail and charity options.

## B8 — Hardening
- `test/consolidated.e2e.ts` scenarios S1–S12 mapped to AC1–AC12 (see PROMPTS).
- `test/consolidated.contract.check.ts` covers the new bodies.
- `npm run docs:openapi`, update `docs/API.md`, and a pointer in `docs/consolidated-collections/SPEC.md` §7.9.
- Walk `QA.md` §1 with real HTTP calls.
- **Accept when:** all scenarios pass on a DB the user confirmed; `npm test`, lint and build pass; the QA §1 rows are ticked.
