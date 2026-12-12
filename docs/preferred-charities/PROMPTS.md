# Preferred Charities — Backend prompts (svforb)

Paste one prompt per new session, in order, starting in `/Users/swagatkumardash/projects/svforb`.
After each report: review it, tick `MILESTONES.md`, then continue.

---

## B1 — Schema, migration, chilled-food field

```
Read /Users/swagatkumardash/projects/svforb/docs/preferred-charities/BASE_PROMPT.md and follow it.
You are implementing milestone B1 from docs/preferred-charities/MILESTONES.md.

Goal: add the data model in SPEC §5 (plus Site.acceptsChilledFood, X9) without changing behaviour, and
let charities save the chilled-food setting (SPEC §9.6).

Tasks:
1. Read prisma/schema.prisma (ConsolidatedGroup, ConsolidatedSchedule, ConsolidatedCollection, Site,
   Organisation, FoodListing exclusivity fields) and the two newest migration folders for style.
2. Add the enums, fields and ConsolidatedCharityInvitation model exactly as SPEC §5 (names, defaults,
   uniques, indexes). Relations: invitation → collection (Cascade), → Organisation (charityOrgId),
   → Site (charitySiteId); collection.acceptedInvitationId → invitation (optional, unique, SetNull).
   Name relations explicitly.
3. Hand-write prisma/migrations/<next timestamp>_consolidated_preferred_charities/migration.sql —
   additive only. Do NOT apply it anywhere. Review it line by line against the schema; if you want to
   use `prisma migrate diff` with a shadow DB, ask me first.
4. npx prisma validate && npx prisma generate.
5. X9 (SPEC §9.6, §7.6): find the endpoint charities use to update their site (grep the sites/charity
   modules for the site update DTO) and its permission check ("can edit site"). Add optional
   `acceptsChilledFood: boolean` to it, persist it, return it in the charity site GET. Then add
   a helper canAnswerChilledFood(user, siteId) = charity org SUPER_ADMIN/ORG_ADMIN of the site's org
   (OrgMemeberShip.orgRole) OR siteAccess.siteRole = SITE_ADMIN on that site (SPEC §7.6.1). Then
   GET /consolidated/charity/chilled-food (pending = sites the caller can answer with
   acceptsChilledFood null — org admins: all their charity's sites; site admin: own site; [] for
   anyone else) and PUT /consolidated/charity/chilled-food ({ sites: [{ siteId, acceptsChilledFood:
   boolean }] }; any site the caller can't answer → 403 PC_NOT_YOUR_SITE, nothing saved; first answer
   wins — use a conditional update `where acceptsChilledFood IS NULL` so an already-answered site is
   skipped, not overwritten; returns the new pending list; audit row). If the existing permission
   model doesn't match this, ask me (AskUserQuestion) with options.
6. Create docs/preferred-charities/DEPLOYMENT.md (migration name, additive statement, rollback SQL in
   reverse order, "run prisma migrate deploy before the code deploy", "existing collections become
   ANY_NEARBY").

Tests: X9 specs — site update accepts true/false and rejects other types; canAnswerChilledFood
table-driven (org SUPER_ADMIN/ORG_ADMIN yes for every site of their org, ORG_MEMBER no, SITE_ADMIN yes
for own site only, STAFF/DRIVER no, other org no); pending for org admin = all null sites, for site
admin = own site only, [] for staff/driver/host/farmer; PUT rejects a site the caller can't answer
with PC_NOT_YOUR_SITE and saves nothing; first answer wins (site already answered by the site admin
is not overwritten by a later org-admin PUT); returns the remaining pending list.
Run npm test, npm run lint, npm run build. Report per BASE_PROMPT.
```

---

## B2 — Eligibility + charity options

```
Read /Users/swagatkumardash/projects/svforb/docs/preferred-charities/BASE_PROMPT.md and follow it.
You are implementing milestone B2 from docs/preferred-charities/MILESTONES.md.

Goal: BR1/BR2 eligibility as one reusable module, and GET
/api/v1/consolidated/groups/:groupId/charity-options exactly as SPEC §9.1 (screen S2, AC2, BR12 re-check).

Tasks:
1. Read FoodListingService.getNearbyListings + resolveNearbyRadiusKm (radius + PostGIS SQL),
   CharityPickupPrefs and Site.pickupRadiusKm usage (grep where each is written — which one does the
   charity app edit?), Organisation/Site/User models for anything meaning suspended / approved /
   verified, ConsolidatedAccessService (schedule permission, BR13), consolidated-groups.controller.ts.
2. BEFORE coding, report to me (AskUserQuestion) what you found for: (a) the charity's own pickup
   distance field(s) and the resolution order you propose, (b) the field(s) meaning suspended / not
   approved for food for people — or that none exist. Offer options with a recommendation.
3. services/consolidated-eligibility.ts: pure `charityRadiusKm(...)` and `eligibilityReason(...)`
   (null | OUT_OF_RANGE | INACTIVE | NOT_A_CHARITY | NOT_FOUND), plus a service method running ONE SQL
   query that returns eligible charity sites for a point with distanceKm (ST_Distance on geography,
   point = collection point lat/lng), optional q (ILIKE org name / site name / suburb) and optional
   siteIds (for the re-check, returning ineligible ones with reasons).
4. services/consolidated-charity-options.service.ts: options(caller, groupId, {pointId?, q?, siteIds?})
   → { pointId, eligibleCount, collectedBefore, nearby, selected? }. collectedBefore = charity orgs with
   a completed (COLLECTED or later — check FoodClaim statuses) claim on a listing whose siteId is any
   site of the group (participating sites incl. host). Each org shown once, at its nearest eligible
   site. Both lists sorted by distance; no site in both. Include acceptsChilledFood. distanceKm 1 dp.
5. Controller route + DTO (siteIds as comma list → int[]); BR13 permission; foreign pointId → 404.

Tests (table-driven where possible): radius resolution order; each reason; distance == radius is
eligible; inactive/deactivated/unlocated/non-charity excluded; collectedBefore only counts group
sites; dedupe; sort; q; selected re-check; 403; 404. Report per BASE_PROMPT.
```

---

## B3 — Configure & invite, edits, remember

```
Read /Users/swagatkumardash/projects/svforb/docs/preferred-charities/BASE_PROMPT.md and follow it.
You are implementing milestone B3 from docs/preferred-charities/MILESTONES.md.

Goal: BR3, BR4, BR10, BR11, BR12, BR13, X6, X8; AC4, AC9, AC12.

Tasks:
1. Read dto/schedule.dto.ts, dto/collection.dto.ts, ConsolidatedScheduleService (create, generate,
   update), services/consolidated-schedule.ts, ConsolidatedCollectionService (update, cancel),
   the worker's generate step, the charity-heads-up endpoint, ConsolidatedNotifierService,
   consolidated.errors.ts, and the B2 eligibility module.
2. Add the error codes in SPEC §9 (PC_CHARITY_NOT_ELIGIBLE carries siteIds; PC_INVITATION_CLOSED
   carries reason + listingId — make the error helper support extra fields if it doesn't).
3. DTOs per SPEC §9.2. validatePreferred(groupId, pointId, siteIds): ≤3, unique, one per org, all
   eligible for that point (B2) — else the specific code. PREFERRED_FIRST + [] → PC_CHARITIES_REQUIRED.
4. Persist mode + list on schedule and collection; rememberForGroup per SPEC §9.2 / §13.11.
5. services/consolidated-preferred.ts: pure deriveOfferStage() (SPEC §6.2) and preferredEditPolicy()
   (SPEC §6.4), plus inviteRound(tx, collection) that creates PENDING invitations for the current round
   and returns who to notify. Call it in the SAME transaction as one-off creation and in generate()
   (re-check eligibility at generate; skip + collect ineligible for a host push). Set
   preferredStatus = WAITING. Push PICKUP_INVITATION after commit. No heads-up / new-listing alert.
6. Edits via preferredEditPolicy:
   - charities added/removed → new PENDING / CLOSED(REMOVED) + PICKUP_INVITATION_CANCELLED;
     removing the ACCEPTED one → clear acceptedInvitationId, back to WAITING, re-invite non-declined.
   - switch to ANY_NEARBY (BR11) → close open as SWITCHED_TO_ANY, notify, preferredStatus null.
   - BR10: date / pickup window / collection point changed while WAITING or ACCEPTED → bump
     invitationRound, close PENDING/ACCEPTED as REISSUED, re-check eligibility for the new point/time,
     create new-round PENDING for non-declined eligible charities, response.removedCharities = the
     ineligible ones (+ CONSOLIDATED_CHARITY_REMOVED to host), PICKUP_INVITATION with the
     "changed" copy to the re-invited. If nobody remains → leave a TODO(B5) call to openToAll(NONE_ELIGIBLE).
   - series edit applies to future, non-detached collections in ANY_NEARBY (list-by in future),
     WAITING or ACCEPTED only.
   - after publish → PC_LOCKED (X6).
7. Cancel collection → open invitations CLOSED(CANCELLED) + push.
8. X8: charity-heads-up returns 409 PC_LOCKED while WAITING or ACCEPTED.
9. Group + schedule payloads return preferredCharities (CharityRef incl. acceptsChilledFood).
10. Audit every invitation created/closed.

Tests: each validation code; one-off create → N invitations + N pushes, no alert; ANY_NEARBY → none;
generate twice → no duplicates; generate skips an ineligible charity and tells host; every row of
preferredEditPolicy (table-driven); BR10 reissue incl. accepted reset + removedCharities; BR11;
remember on/off; cancel; heads-up blocked; deriveOfferStage table-driven. Report per BASE_PROMPT
(run the e2e script only if I confirm a DB).
```

---

## B4 — Charity replies

```
Read /Users/swagatkumardash/projects/svforb/docs/preferred-charities/BASE_PROMPT.md and follow it.
You are implementing milestone B4 from docs/preferred-charities/MILESTONES.md.

Goal: BR5, BR6, BR8 (all declined), BR9; AC5, AC7; SPEC §9.5 and the §8 accept-after-fallback case.

Tasks:
1. Read consolidated-charity.controller.ts (how charity callers are authorised), ClaimsService
   (transaction + SELECT … FOR UPDATE), ConsolidatedAuditService, the B3 preferred service.
2. services/consolidated-charity-invitation.service.ts with list(caller, status), detail, accept,
   decline, withdraw; routes under /consolidated/charity/invitations. Authorise by access to
   invitation.charitySiteId or admin of charityOrgId → else 403 PC_NOT_YOUR_INVITATION.
3. accept: transaction, lock the collection row, re-read. Require invitation PENDING, current round,
   preferredStatus WAITING, acceptedInvitationId null → else 409 PC_INVITATION_CLOSED with
   reason ANOTHER_ACCEPTED | OPENED_TO_ALL | REISSUED | CANCELLED and listingId when the listing is
   live and the caller didn't decline. Set ACCEPTED, acceptedInvitationId, preferredStatus ACCEPTED,
   close other PENDING as ANOTHER_ACCEPTED. Catch P2002 → same 409. After commit: host push
   CONSOLIDATED_CHARITY_ACCEPTED, PICKUP_INVITATION_CLOSED to the others.
4. decline (PENDING only): DECLINED + respondedAt. If no PENDING/ACCEPTED remain in the current round
   → leave a TODO(B5) call to openToAll(ALL_DECLINED); else host push CONSOLIDATED_CHARITY_DECLINED.
5. withdraw (ACCEPTED, not claimed): WITHDRAWN. Pure withdrawOutcome({ published, pastListBy,
   reinvitable }) → REINVITE (reopen ANOTHER_ACCEPTED rows of current round to PENDING, clear
   respondedAt, preferredStatus WAITING, PICKUP_INVITATION) | FALLBACK (TODO(B5) openToAll
   CHARITY_WITHDREW) | RELEASE (TODO(B6) releaseExclusive CHARITY_WITHDREW). Host push
   CONSOLIDATED_CHARITY_WITHDRAWN with the outcome sentence.
6. detail/list payload exactly SPEC §9.5 (hostName = group's business org name; siteCount =
   participatingSiteIds length; otherCharitiesAsked = current-round invitations minus this one, not
   CLOSED(REMOVED/INELIGIBLE); replacedByInvitationId for REISSUED; can* flags; pendingCount on list).
   Never outlet names.
7. Audit every reply.

Tests: accept happy path; second accept → 409 ANOTHER_ACCEPTED; accept after fallback → 409
OPENED_TO_ALL + listingId; accept old round → 409 REISSUED; P2002 path; decline last vs not last;
withdrawOutcome table-driven; REINVITE path; 403; list open/all + pendingCount; payload has no outlet
names. Report per BASE_PROMPT.
```

---

## B5 — Fallback, reminders, eligibility sweep, offer-now

```
Read /Users/swagatkumardash/projects/svforb/docs/preferred-charities/BASE_PROMPT.md and follow it.
You are implementing milestone B5 from docs/preferred-charities/MILESTONES.md.

Goal: BR7, BR8 (host), X7 reminders, SPEC §8 eligibility edge case, §9.3 offer-to-everyone, §9.7
publish/reopen; AC6, AC8.

Tasks:
1. Read workers/consolidated.worker.ts (step(), stamp guards, autoClose), the publish service,
   reopen logic, and the TODO(B5) hooks left in B3/B4.
2. openToAll(tx, collectionId, reason, now) in the preferred service: conditional update where
   preferredStatus = WAITING (idempotent) → OPENED_TO_ALL, openedToAllAt, reason; close PENDING as
   CLOSED(OPENED_TO_ALL). After commit: host push CONSOLIDATED_OPENED_TO_ALL (SPEC §11 copy) unless
   reason = HOST_OFFERED. Wire the TODO(B5) hooks.
3. Sweep steps in SPEC §10 order: preferredEligibility (WAITING/ACCEPTED; ineligible → close
   INELIGIBLE + host CONSOLIDATED_CHARITY_REMOVED + charity PICKUP_INVITATION_CANCELLED; accepted one
   lost → re-invite non-declined; none left → openToAll(NONE_ELIGIBLE)), preferredReminder (X7
   constants PREFERRED_REMINDER_HOURS = 24 in consolidated.constants.ts; reminderSentAt stamp),
   preferredFallback (WAITING, COALESCE(reopenedUntil, submissionsCloseAt) <= now → LIST_BY_TIME).
4. POST /consolidated/collections/:id/offer-to-everyone (BR13 permission): WAITING → openToAll
   (HOST_OFFERED) + PICKUP_INVITATION_CLOSED to closed invitees; OPENED_TO_ALL → 200 no-op;
   otherwise 409 PC_LOCKED. Return the dashboard payload. Audit.
5. publish(): if WAITING, openToAll(LIST_BY_TIME) inside the publish transaction first. Reopen never
   reverts OPENED_TO_ALL (regression test).

Tests: each sweep step's where clause + idempotency (2nd run: no push); reminder boundaries (23h59 no,
24h yes, list-by < 24h after sentAt → never); eligibility loss of pending vs accepted vs all; fallback
host push sent for LIST_BY_TIME/ALL_DECLINED/NONE_ELIGIBLE but not HOST_OFFERED; offer-now per stage;
publish while WAITING; reopen regression. Report per BASE_PROMPT.
```

---

## B6 — Exclusive publish, release, decliner hiding

```
Read /Users/swagatkumardash/projects/svforb/docs/preferred-charities/BASE_PROMPT.md and follow it.
You are implementing milestone B6 from docs/preferred-charities/MILESTONES.md.

Goal: X1, X2, X3 (and BR6 holding while the charity is engaged).

Tasks:
1. Read ConsolidatedPublishService.publish, ListingQueueService.enqueueNewListing, listing.worker.ts
   (alert recipients), connection.rules.ts (isExclusive, canAccessListing, assertCanClaim,
   visibilitySql/visibilityWhere, releaseReasonFor), connection.daily.service.ts (release,
   releaseToNetwork), FoodListingService.getNearbyListings + detail, ClaimsService.
2. Publish with acceptedInvitationId: master listing exclusiveToOrgId/SiteId = accepted charity.
   The exclusivity must NEVER lapse by time (X1/X2): read isExclusive/canAccessListing and any sweep
   in connection.daily.service.ts that auto-releases expired exclusive listings (shouldAutoRelease,
   publishedListingSweepAction) — make sure consolidated master listings are NOT picked up by those
   (choose exclusiveUntil = pickupEndAt or null accordingly, and/or exclude consolidatedRole = MASTER
   from the Connections sweep). Explain your choice in the report; ask me if it's not clean.
   Skip the nearby alert; push PICKUP_INVITATION_READY (invitationId, listingId) = claim reminder 1.
3. releaseExclusive(collectionId, reason ∈ HOST_OFFERED | CHARITY_WITHDREW): Connections release
   mechanics (map to ListingReleaseReason BUSINESS_RELEASED / CHARITY_DECLINED — ask me if you'd map
   differently), conditional update on exclusiveReleasedAt (idempotent), preferredStatus OPENED_TO_ALL
   + reason, nearby alert minus decliners, host CONSOLIDATED_RELEASED (withdraw case), accepted charity
   PICKUP_INVITATION_CLOSED (host case). Fill the TODO(B6) hook.
4. POST /consolidated/collections/:id/release (BR13): EXCLUSIVE → HOST_OFFERED; already released →
   200; else 409 PC_LOCKED. Audit. There is NO time-based auto release anywhere (X2).
   Sweep steps (after preferredFallback, SPEC §10): exclusiveClaimReminder — EXCLUSIVE, unclaimed,
   pickupStartAt - PREFERRED_CLAIM_REMINDER_MINUTES (30, in consolidated.constants.ts) <= now,
   claimReminderAt null → PICKUP_INVITATION_CLAIM_REMINDER to the accepted charity;
   exclusiveUnclaimedAlert — EXCLUSIVE, unclaimed, pickupStartAt <= now, unclaimedHostAlertAt null →
   CONSOLIDATED_CHARITY_NOT_CLAIMED to the host. Both stamp-guarded.
5. X3: one shared fragment `consolidatedDeclinedWhere(viewerOrgId)` = NOT EXISTS an invitation in ANY
   round with status DECLINED/WITHDRAWN for viewer org on the collection whose masterListingId =
   listing.id. Apply to nearby listings, listing detail (404), alert recipients, ClaimsService (403,
   clear message). Keep it beside connection.rules.ts so listing visibility lives in one place.

Tests: ANY_NEARBY publish unchanged (regression); exclusive hidden/unclaimable for others, claimable
for accepted, and STILL exclusive after pickupStartAt (no lapse, Connections sweep ignores it);
host release + withdraw release, idempotent; claim reminder at 30 min before (not at 31, once only,
not if claimed); host alert at pickup start (once, not if claimed); no step ever releases; alert
excludes decliners; decliner nearby/detail/claim blocked in every stage; non-declined preferred
charity claims after release. Report per BASE_PROMPT.
```

---

## B7 — Views

```
Read /Users/swagatkumardash/projects/svforb/docs/preferred-charities/BASE_PROMPT.md and follow it.
You are implementing milestone B7 from docs/preferred-charities/MILESTONES.md.

Goal: everything the web/app render — SPEC §9.4, X4, X5, US4, AC11 — and Updates.

Tasks:
1. Read ConsolidatedViewService (dashboard, listCollections, TAB_STATUSES, claim mapping) and the
   group/schedule serialisers. Also read what host Updates consume: the app's
   src/components/consolidated/ConsolidatedUpdatesSection.tsx and the web's
   components/business/BusinessUpdatesView.tsx (other repos, read-only).
2. Dashboard additions exactly SPEC §9.4 using deriveOfferStage; invitations = current round by rank;
   acceptedCharity with phone; claim.charitySiteId/charityPhone only when that charity accepted or
   claimed (X5).
3. List charitySummary (stage, charityName, asked, declined, pending) — one query per page.
4. X4 overdue: pure predicate + where builder; Active excludes overdue. Keep other tabs as they are.
5. If host Updates use an endpoint other than listCollections/dashboard, add charitySummary there.
6. Re-verify group/schedule/invitation payloads against SPEC §9.

Tests: payload per stage; phone privacy; summary counts; overdue predicate table-driven; no N+1 (mock
call count). Report per BASE_PROMPT and paste sample JSON: dashboard WAITING / ACCEPTED / EXCLUSIVE,
list item per chip, invitation detail, charity options.
```

---

## B8 — Hardening

```
Read /Users/swagatkumardash/projects/svforb/docs/preferred-charities/BASE_PROMPT.md and follow it.
You are implementing milestone B8 from docs/preferred-charities/MILESTONES.md.

1. Ask me which database the e2e script may use.
2. Extend test/consolidated.e2e.ts with scenarios (assert DB state AND captured pushes):
   S-AC2 options only return in-range charities; S-AC4 save with 2 → 2 invitations, no alert;
   S-AC5 two accepts → one winner, other 409 ANOTHER_ACCEPTED; S-AC6 list-by passes → fallback + host
   push; S-AC7 all decline → immediate fallback; S-AC8 offer now; S-AC9 point change → out-of-range
   charity removed, host told, others reissued; S-AC12 recurring → per-date invitations;
   S-X1 accept → exclusive publish → claim; S-X2 not claimed → claim reminder at -30 min → host alert
   at pickup start → still exclusive (no auto release) → host releases → other charity claims;
   S-BR9 withdraw before list-by → re-invite, after → fallback/release; S-X3 decliner never sees/claims;
   S-REG ANY_NEARBY behaves exactly as before.
3. Extend test/consolidated.contract.check.ts with the web/app bodies (schedule create/update with
   the 3 fields, collection PATCH, empty POSTs, charity site update with acceptsChilledFood).
4. npm run docs:openapi; update docs/API.md; add a pointer in docs/consolidated-collections/SPEC.md §7.9
   to docs/preferred-charities/SPEC.md §11.
5. Walk QA.md §1 against the local server with curl using test accounts I give you; tick each row.
Run all BASE_PROMPT checks and report with scenario output.
```
