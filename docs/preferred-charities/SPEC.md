# Consolidated Collections: Preferred Charities — Shared Specification (v2)

> **This file is the single source of truth for the "Preferred charities" feature.**
> Identical copies live in all three repos (`diff` them after any change):
> - Backend (canonical): `svforb/docs/preferred-charities/SPEC.md`
> - Enterprise web: `Saveful-enterPrise/docs/preferred-charities/SPEC.md`
> - Mobile app: `saveful-for-business-rn/docs/preferred-charities/SPEC.md`
>
> **Built from the client brief:** "S4B Consolidated Collections: Preferred Charities – Technology
> Development Brief". Its IDs are kept unchanged: user stories **US1–US9**, business rules
> **BR1–BR13** and acceptance criteria **AC1–AC12**. Items the brief leaves open, which we decided with
> the product owner, are marked **X1–X9** (§4). Screen numbers **S1–S8** are the brief's mockups 1–8.
>
> This feature extends Consolidated Collections. For the base feature (groups, schedules,
> collections, publish, master listing, item check), read
> `/Users/swagatkumardash/projects/svforb/docs/consolidated-collections/SPEC.md`. Only the backend
> repo has it.

---

## 0. How to use this document (for AI agents and developers)
1. Read this SPEC end to end. Then read your repo's `MILESTONES.md` and your milestone's prompt in
   `PROMPTS.md`.
2. Cite rule IDs in code comments where a rule is enforced, e.g. `// BR5: first accept wins`.
3. **Do not invent behaviour or API fields.** If this SPEC does not cover something, check §13. If §13
   doesn't cover it either, **stop and ask the user** with 2–4 options and a recommended one.
4. Every new backend symbol is prefixed `Consolidated…`. Charity-facing push types are prefixed
   `PICKUP_INVITATION…`, never `CONSOLIDATED_…`, because the app routes `consolidated_*` pushes to
   the host dashboard.
5. Charity-facing UI never shows "consolidated", "group", or the names of contributing outlets. It
   may show the host business name and the **number** of sites.
6. **Scope:**
   - This applies to **Consolidated Collections only**.
   - It does **not** change Make Food Count surplus listings, Connections (regular collections), or how charities set their pickup distance.

## 1. Summary
When a host schedules a consolidated collection, it can choose **up to three preferred charities**.
All of them are invited **at the same time, when the collection is saved**, and the **first to accept
collects**. If nobody has accepted by the **"Sites must list food by"** time (the *list-by time*), the
collection opens to **every eligible nearby charity**, as it does today.

**Why:** hosts want food to go to charities they trust. Asking at scheduling time gives charities days
to commit instead of 15 minutes.

**Who uses what:**
| Surface | Who | What they get |
|---|---|---|
| Enterprise web (`Saveful-enterPrise`) | Host business only | S1, S2, S3, S5, S6, S7, S8 |
| Mobile app (`saveful-for-business-rn`) | Host business **and** charity | Host: S1, S2, S3, S5, S6, S7, S8. Charity: S4, invitation list in Updates, the one-time chilled-food popup and the per-site setting (X9, §7.6) |
| Backend (`svforb`) | — | All rules, data, sweep, notifications |

## 2. User stories (from the brief)
| ID | As a… | I want to… | So that… |
|---|---|---|---|
| US1 | Host site manager | choose up to 3 preferred charities when scheduling | food goes to charities we trust first |
| US2 | Host site manager | keep "Any nearby charity" as the simple option | scheduling is no slower when I don't need this |
| US3 | Host site manager | have the group remember my charities | I don't re-pick them every time |
| US4 | Host site manager | see who has accepted, declined or not replied | I know whether a charity is coming |
| US5 | Host site manager | offer the collection to everyone early | I'm not left waiting if my charities can't come |
| US6 | Charity | get an invitation with the date, time and place | I can decide whether we can collect |
| US7 | Charity | accept or decline with one tap | replying is quick |
| US8 | Charity | be told if another charity accepted first | I don't send a driver for nothing |
| US9 | Saveful | have unclaimed food always open to everyone | food isn't wasted |

## 3. Business rules (from the brief, with implementation notes)
| ID | Rule | Implementation notes |
|---|---|---|
| **BR1** | **Eligibility:** a charity appears in the picker only if the collection point is within **that charity's own pickup distance**. Measure from the **collection point**, not the host site's address. | Charity radius = `Site.pickupRadiusKm ?? CharityPickupPrefs.radiusKm ?? DEFAULT_NEARBY_RADIUS_KM` (the same resolution `FoodListingService.resolveNearbyRadiusKm` uses; B2 confirms which field the charity app edits). Distance is measured from the collection point's lat/lng to the charity site's lat/lng (PostGIS). The UI never shows a radius line. |
| **BR2** | Exclude charities that are inactive, suspended or not approved for food for people. | Org type is `CHARITY`, `CHARITY_SINGLE` or `CHARITY_MULTI` (food for people; farmers and animal feed are excluded). `Site.isActive` must be true with `deactivatedAt` null, and lat/lng must be set. Suspension/approval: B2 must find the real field(s). If none exist, **ask the user**. |
| **BR3** | **Maximum 3** preferred charities per collection. | At most one site per charity organisation (X3 hides per organisation). |
| **BR4** | **Timing:** invitations are sent when the collection is saved. For recurring collections, each date is a separate invitation, sent when that date's collection is created. | Covers both the one-off create path and the sweep's `generate` step (14-day horizon). |
| **BR5** | **First to accept wins.** Acceptance is atomic: if two charities accept at the same moment, only the first recorded acceptance succeeds, and the other sees "Another charity is collecting this time". | Lock the collection row (`SELECT … FOR UPDATE`) in a transaction. `acceptedInvitationId @unique` is the backstop. |
| **BR6** | Once a charity accepts, the remaining invitations close and the collection is not opened to other charities. | The publish is exclusive to that charity (X1). The only exception is the US9 safety net (X2). |
| **BR7** | **Fallback:** if no preferred charity has accepted by the list-by time, the collection automatically opens to every eligible nearby charity, as a standard consolidated listing. | List-by time = `reopenedUntil ?? submissionsCloseAt`. "Opens" means `preferredStatus = OPENED_TO_ALL`. From then on the standard flow applies: the host publishes as today, and the existing nearby new-listing alert goes out on publish. |
| **BR8** | The fallback also happens immediately if every invited charity declines, or when the host taps **Offer to everyone now**. | — |
| **BR9** | If an accepting charity withdraws **before** the list-by time, reopen the invitation to the other preferred charities that haven't declined. If none remain, apply the fallback. After the list-by time, apply the fallback straight away. | After an exclusive publish, a withdrawal releases the listing (X2). |
| **BR10** | **Changes after saving:** if the host changes the date, pickup window or collection point, cancel open invitations and send new ones. Re-check BR1 for each chosen charity and tell the host about any that are no longer eligible. | Decided (§13): an **accepted** invitation is also reset. Every non-declined, still-eligible charity is invited again in a new *round*. The host is warned before saving if a charity had accepted. Only applies before publish. |
| **BR11** | If the host switches to **Any nearby charity** after saving, cancel all open invitations and notify the invited charities. | — |
| **BR12** | **Remember for this group:** store the chosen charities on the collection group and pre-select them for the next collection. Re-check eligibility each time; drop and flag any that no longer qualify. | — |
| **BR13** | Only host site managers with permission to schedule collections can choose preferred charities. | Reuse the existing schedule permission in `ConsolidatedAccessService`. |

## 4. Decisions beyond the brief (X-rules, agreed with the product owner)
| ID | Rule |
|---|---|
| **X1** | **Exclusive publish.** If an invitation is `ACCEPTED` when the host publishes, the master listing is published **exclusive to that charity** (`FoodListing.exclusiveToOrgId/SiteId`). The exclusivity **never lapses by time**: set `exclusiveUntil` so the Connections helpers keep it exclusive until the host releases it (e.g. `pickupEndAt`, or null if `isExclusive` treats null as no expiry; B6 checks this). Only that charity is notified ("Ready to claim"), and it still claims through the existing `POST /claims`. |
| **X2** | **Release is host-only, with reminders (US9).** There is **no automatic release** for a charity that is late to claim, because it may still be on its way and the host must avoid two charities turning up. Instead: (1) the accepted charity gets **2 claim reminders**: "Ready to claim" when published, then, if still unclaimed **30 min before `pickupStartAt`**, "Please claim it now or {Host} may offer it to everyone" (`PREFERRED_CLAIM_REMINDER_MINUTES = 30`); (2) at **`pickupStartAt`**, if still unclaimed, the **host** is alerted: "{Charity} hasn't claimed yet", with Call / Message / **Release to everyone**; (3) only the host's **Release to everyone** opens it to all eligible nearby charities (reason `HOST_OFFERED`). Exception: if the accepted charity **withdraws** after publish, it is released automatically (reason `CHARITY_WITHDREW`, BR9), because the charity said it isn't coming. |
| **X3** | **Decliners never see it.** A charity **organisation** that declined or withdrew from a collection never sees it or can claim it: not in nearby lists, listing detail, new-listing alerts or the Updates inbox, and `POST /claims` returns 403. Preferred charities that never replied, or whose invitation closed for another reason, can claim once it's open to all. |
| **X4** | **Overdue tab.** Overdue = (a) `OPEN`/`SUBMISSIONS_CLOSED`/`PUBLISHED` with `pickupStartAt <= now` (pickup started, nobody claimed) or (b) `CLAIMED`/`AWAITING_ITEM_CHECK` with `pickupEndAt < now`. Overdue rows are excluded from Active. |
| **X5** | **Call / Message** (S5) open `tel:` and `sms:` with the charity site's contact phone. The phone is returned only once that charity has accepted or claimed. |
| **X6** | **Edit lock.** Preferred-charity settings can't be changed after the collection is published (`409 PC_LOCKED`). Time and point changes after publish follow the existing material-change flow and don't touch invitations. |
| **X7** | **Timings are config:** reminder after `PREFERRED_REMINDER_HOURS = 24` (only if the list-by time is more than 24 h away), and the late-save warning when saving less than `PREFERRED_LATE_SAVE_MINUTES = 60` before the list-by time. Both are constants (brief open decision 4: to be confirmed with charity partners). |
| **X8** | **No general alert while preferred** (AC4): while `preferredStatus` is `WAITING` or `ACCEPTED`, the existing "charity heads-up" action is disabled (`409 PC_LOCKED`) and no new-listing alert is sent. |
| **X9** | **Chilled food.** A new **per-site** field `acceptsChilledFood Boolean?` on charity sites. The picker row shows "chilled food OK" (true), "no fridge" (false), or **distance only** (null, not answered yet). A charity that hasn't answered is still eligible and can be chosen. It's collected by a **one-time, non-skippable popup** in the app (§7.6), and can be changed later per site in site settings. |

---

## 5. Data model (exact Prisma is in backend milestone B1)

The brief's data table, mapped to code:
| Brief | Code |
|---|---|
| Collection `collector_mode` (`preferred_first` / `any_nearby` default) | `ConsolidatedCollection.collectorMode: ConsolidatedCollectorMode` |
| Collection `preferred_status` (`waiting`, `accepted`, `opened_to_all`) | `ConsolidatedCollection.preferredStatus: ConsolidatedPreferredStatus?` (null for `ANY_NEARBY`) |
| Collection `opened_to_all_reason` (`list_by_time`, `all_declined`, `host_offered`, `charity_withdrew`) | `ConsolidatedCollection.openedToAllReason` (+ `NONE_ELIGIBLE` for the edge case in §8) |
| Collection invitation (`collection_id`, `charity_id`, `status`, `sent_at`, `responded_at`; status `pending`, `accepted`, `declined`, `closed`, `withdrawn`) | `ConsolidatedCharityInvitation`, with `closedReason` saying why it closed |
| Collection group `preferred_charity_ids` (up to 3) | `ConsolidatedGroup.preferredCharitySiteIds Int[]` |

```prisma
enum ConsolidatedCollectorMode     { ANY_NEARBY PREFERRED_FIRST }
enum ConsolidatedPreferredStatus   { WAITING ACCEPTED OPENED_TO_ALL }
enum ConsolidatedOpenToAllReason   { LIST_BY_TIME ALL_DECLINED HOST_OFFERED CHARITY_WITHDREW NONE_ELIGIBLE }
enum ConsolidatedInvitationStatus  { PENDING ACCEPTED DECLINED CLOSED WITHDRAWN }
enum ConsolidatedInvitationClosedReason {
  ANOTHER_ACCEPTED   // BR5/BR6
  OPENED_TO_ALL      // BR7/BR8 fallback
  REISSUED           // BR10: details changed, a new round was sent
  REMOVED            // host removed this charity (edit)
  SWITCHED_TO_ANY    // BR11
  INELIGIBLE         // BR10/BR12/§8: no longer meets BR1/BR2
  CANCELLED          // collection cancelled
}

model ConsolidatedGroup {          // + field
  preferredCharitySiteIds Int[] @default([])   // BR12, max 3
}
model ConsolidatedSchedule {       // + fields
  collectorMode           ConsolidatedCollectorMode @default(ANY_NEARBY)
  preferredCharitySiteIds Int[] @default([])
}
model ConsolidatedCollection {     // + fields
  collectorMode          ConsolidatedCollectorMode   @default(ANY_NEARBY)
  preferredCharitySiteIds Int[] @default([])        // the chosen list for this date
  preferredStatus        ConsolidatedPreferredStatus?
  openedToAllAt          DateTime?
  openedToAllReason      ConsolidatedOpenToAllReason?
  invitationRound        Int @default(1)            // BR10 bumps it
  acceptedInvitationId   Int? @unique
  exclusiveReleasedAt    DateTime?                  // X2 idempotency stamp (host release / withdraw)
  claimReminderAt        DateTime?                  // X2 reminder 2 sent (30 min before pickup)
  unclaimedHostAlertAt   DateTime?                  // X2 host alert sent (at pickup start)
  charityInvitations     ConsolidatedCharityInvitation[]
}
model ConsolidatedCharityInvitation {
  id             Int @id @default(autoincrement())
  collectionId   Int                 // onDelete: Cascade
  round          Int                 // = collection.invitationRound when sent
  charityOrgId   Int
  charitySiteId  Int
  rank           Int                 // 1..3, order chosen by the host
  status         ConsolidatedInvitationStatus @default(PENDING)
  closedReason   ConsolidatedInvitationClosedReason?
  sentAt         DateTime @default(now())
  respondedAt    DateTime?
  closedAt       DateTime?
  reminderSentAt DateTime?           // X7
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  @@unique([collectionId, round, charitySiteId])
  @@unique([collectionId, round, charityOrgId])
  @@index([charityOrgId, status])
  @@index([collectionId, status])
}
model Site {                        // + field (X9)
  acceptsChilledFood Boolean?
}
```
- Existing rows become `ANY_NEARBY` with a null `preferredStatus`, so behaviour is unchanged.
- The "current" invitations of a collection are those with `round = collection.invitationRound`.
  Decliner hiding (X3) looks at **all** rounds.
- Every invitation, reply, reissue, removal and fallback writes an audit row (`ConsolidatedAuditService`)
  with actor and time. That is the brief's "Log every invitation, reply and fallback".

## 6. States

### 6.1 Collection preferred status (brief diagram, 5 states)
```
Host saves (Preferred first) ──invitations sent──► WAITING ──first to accept──► ACCEPTED ──on the day──► Pickup (existing flow)
                                                   │  ▲                           │
             list-by time / all declined /         │  └──withdraw before list-by──┘ (BR9)
             host offers now / none eligible       ▼
                                             OPENED_TO_ALL ──a charity claims──► Pickup (existing flow)
Any nearby charity ───────────────────────────────────────────────► standard flow (preferredStatus null)
```

### 6.2 Derived `offer.stage` (returned by the API for the UI)
| `offer.stage` | When |
|---|---|
| `ANY_NEARBY` | `collectorMode = ANY_NEARBY`, not claimed |
| `WAITING` | `preferredStatus = WAITING` |
| `ACCEPTED` | `preferredStatus = ACCEPTED`, master listing not published |
| `EXCLUSIVE` | `ACCEPTED`, published exclusive (X1), not claimed, not released |
| `OPENED_TO_ALL` | `preferredStatus = OPENED_TO_ALL` (including after the host's X2 release), not claimed |
| `CLAIMED` | collection status `CLAIMED`, `AWAITING_ITEM_CHECK` or `COMPLETED` |
| `CLOSED` | collection `CANCELLED` or `EXPIRED` |

### 6.3 Invitation transitions
| From | To | Trigger |
|---|---|---|
| — | `PENDING` | collection saved or generated (BR4), charity added by edit, new round (BR10), or re-invite after a withdrawal (BR9) |
| `PENDING` | `ACCEPTED` | charity accepts, nobody accepted yet, status `WAITING` (BR5) |
| `PENDING` | `DECLINED` | charity declines |
| `ACCEPTED` | `WITHDRAWN` | accepted charity withdraws before claiming (BR9) |
| `PENDING` | `CLOSED`(`ANOTHER_ACCEPTED`) | another charity accepted (BR6) |
| `PENDING` | `CLOSED`(`OPENED_TO_ALL`) | fallback (BR7/BR8) |
| `PENDING`/`ACCEPTED` | `CLOSED`(`REISSUED`) | BR10 change, replaced by a new-round invitation |
| `PENDING`/`ACCEPTED` | `CLOSED`(`REMOVED` / `SWITCHED_TO_ANY` / `INELIGIBLE` / `CANCELLED`) | edit, BR11, eligibility re-check, cancellation |
| `CLOSED`(`ANOTHER_ACCEPTED`) | `PENDING` | BR9 re-invite (same row, `respondedAt` cleared) |

### 6.4 What the host can change, and when
| `offer.stage` | Change mode/charities | BR10 date/window/point change | Offer to everyone now | Release to everyone |
|---|---|---|---|---|
| `ANY_NEARBY` (unpublished) | yes (to preferred only if the list-by time is in the future) | normal | — | — |
| `WAITING` | yes | reissue round | yes | — |
| `ACCEPTED` | yes (removing the accepted charity → back to `WAITING`, re-inviting non-declined charities) | reissue round (with host warning) | no (409) | — |
| `EXCLUSIVE` | no (`PC_LOCKED`) | existing material-change flow | — | yes |
| `OPENED_TO_ALL`, `CLAIMED`, `CLOSED` | no (`PC_LOCKED`) | existing flow | — | — |

Series edits (`PATCH /schedules/:id`) apply to future, non-detached collections whose stage is
`ANY_NEARBY` (list-by time still in the future), `WAITING` or `ACCEPTED`.

---

## 7. Screens and functional requirements (from the brief; copy is verbatim)

### 7.1 Schedule Collection form — S1, S3, S6, S7 (web + app, host)
1. A section titled **Who should collect?** sits **after "Drop-off window & deadline" and before
   "Participating sites"**.
2. Two radio options sit in **one white card**, in this order:
   - **Preferred charities first** — "We ask them when you save. The first to accept collects."
   - **Any nearby charity** — "Offered to everyone nearby. The first to claim collects."
3. The selected option has a **green border and tint**, matching "How will food reach the collection
   point?" (reuse that component's styles).
4. With no saved preference, **Any nearby charity** is selected by default (S1, AC1). When the group
   has remembered charities, **Preferred charities first** is pre-selected (brief open decision 3).
5. Selecting **Preferred charities first** with no charities chosen **opens the picker straight away**
   (S2, AC2).
6. When Preferred is selected and charities are chosen, the option expands (S3) to show:
   - each charity's name and distance (`{n} km`)
   - a **Change charities** button
   - "**If nobody accepts by {list-by time},** it's offered to every nearby charity." It uses this
     form's "Sites must list food by" value and updates live.
   - a **Remember for this group** checkbox, **ticked by default**
7. Selecting **Any nearby charity** collapses the details but **keeps the chosen charities in memory**
   until the form is saved.
8. When the group has remembered charities, show a **compact card** instead (S7): the charity names,
   "Asked first, then any nearby charity", and a **Change** link that opens the full section (AC10).
9. **BR12 re-check:** remembered charities that are no longer eligible for the chosen point are
   dropped, with a notice: "{Charity} was removed: they no longer collect from {point name}." If none
   remain, fall back to the default (Any nearby).
10. **No eligible charities** for the chosen point: disable **Preferred charities first** and show "No
    charities collect from {point name} yet, so this collection is offered to everyone nearby."
11. **Late save warning** (X7): if the list-by time is less than 60 min away when saving with
    Preferred, show the notice "Charities may not reply in time. If nobody accepts by {time}, it's
    offered to every nearby charity." It doesn't block saving.
12. **BR10 warning:** when editing date, window or point on a collection where a charity accepted,
    confirm: "{Charity} said they'll collect. Changing the date, time or place will ask your charities
    again." On save, show any charities removed as ineligible (from the response).
13. Validation: Preferred with 0 charities shows an inline error ("Choose at least one charity") and
    sends no request.
14. Use the Saveful font and existing form components throughout.

### 7.2 Choose charities — S2 (web modal / app full-screen, host)
1. A full-screen picker titled **Choose charities** (a modal on desktop web), with the search box
   "Search by name or suburb".
2. Helper text: "Choose up to 3. They're all asked at the same time."
3. It shows **only eligible charities** (BR1, BR2) and **no distance radius line**.
4. Two groups, **each sorted by distance**:
   - **Collected from you before**: charities with a **completed collection from any site in the group**
   - **Also nearby**: every other eligible charity
5. Each row shows the name, then "{distance} km" plus ", chilled food OK" or ", no fridge" (X9; omitted when
   unknown). Selected rows have a green border and tint with a ticked checkbox.
6. Up to 3 selections. **At 3, the other checkboxes are disabled** (AC3).
7. Bottom button: **Use 1 charity** / **Use {n} charities**, or **Use any nearby charity** when none are
   selected. That last option reverts the form to Any nearby charity.
8. States:
   - Loading: skeleton.
   - No eligible charities: "No charities collect from here yet."
   - Search with no match: "No charities match "{q}"."
   - Error: retry.

### 7.3 Invitation to the charity — S4 (app, charity)
1. Header **Can you collect?**, sub "{Host} has chosen you as a preferred charity".
2. Rows:
   - **When**: "{Tue 15 Dec}, {2:15 pm – 3:15 pm}"
   - **Where**: "{point name}, {address}"
   - **From**: "{n} sites, one pickup" ("1 site, one pickup")
   - **Food**: "You'll get the full list, with allergens and storage, after {list-by time} on the day"
3. If more than one charity was asked: "{Host} has also asked {one other charity | N other charities}.
   The first to accept gets the pickup."
4. Buttons: **Yes, we'll collect** (primary) and **Not this time** (secondary). One tap each (US7). Not
   this time has no confirm dialog. Yes has none either, but the button shows loading.
5. After another charity accepts: "Another charity is collecting this time", and **both buttons are
   removed** (US8).
6. Other states (no buttons unless stated):
   - Accepted: "You said you'll collect", with "We'll let you know when the food list is ready to claim." and a **Can't make it anymore** link (confirm, then withdraw, BR9).
   - Ready (X1): "Ready to claim", with a **View and claim** button that opens the existing claim flow.
   - Accept after fallback (edge case): "This collection is now open to all nearby charities", with a **View listing** link when published.
   - Declined: "You said you can't collect this time."
   - Changed (BR10, old round): "The details changed. See the new invitation." (links to the new invitation)
   - Cancelled: "This collection was cancelled."
   - Removed or ineligible: "{Host} no longer needs you for this collection."
7. Invitations appear in the charity's **Updates** with a pending count. Tapping one opens S4.

### 7.4 Collection dashboard — S5 (web + app, host)
1. Before anyone accepts: **Waiting for a charity**, "Pickup {window}", and each invited charity
   (current round, by rank) with a pill:
   - **No reply yet** (orange): pending
   - **Not this time** (grey): declined
   - **Accepted** (green)
   - **Can't make it** (grey): withdrawn
2. Fallback line: "At {list-by time} on the day, this opens to every nearby charity."
3. **Offer to everyone now**: confirm ("Offer this collection to every nearby charity now? Your
   preferred charities' invitations will close."), then fallback with reason `HOST_OFFERED` (AC8).
4. After acceptance: **{Charity} will collect**, "Pickup {window}", and **Call** / **Message** (X5).
5. `EXCLUSIVE` (X1, X2): **{Charity} will collect**, with "Published to {Charity}. Only they can see it
   until you release it." plus Call, Message and **Release to everyone** (confirm: "Release this
   collection to every nearby charity? {Charity} may already be on the way. Check with them first.").
   From `pickupStartAt` while unclaimed, show the warning Notice "{Charity} hasn't claimed yet. Call
   them, or release it to every nearby charity."
6. `OPENED_TO_ALL`, by reason:
   - `LIST_BY_TIME`: "No preferred charity accepted by {time}, so it's open to all nearby charities."
   - `ALL_DECLINED`: "Your preferred charities can't make it, so it's open to all nearby charities."
   - `HOST_OFFERED`: "You offered it to all nearby charities."
   - `CHARITY_WITHDREW`: "{Charity} can no longer collect, so it's open to all nearby charities."
   - `NONE_ELIGIBLE`: "None of your preferred charities can collect any more, so it's open to all nearby charities."
7. `ANY_NEARBY`: no change from today.

### 7.5 Consolidated Collections list — S8 (web + app, host)
1. Tabs: **Overdue · Active · Upcoming · Past**, default **Active** (X4).
2. Each card shows one chip and a sub-line (AC11):
| `charitySummary.stage` | Chip | Colour | Sub-line |
|---|---|---|---|
| `ACCEPTED`, `EXCLUSIVE`, `CLAIMED` (with charity) | {Charity} will collect | Green | Accepted (for `ANY_NEARBY` claims: "Claimed") |
| `WAITING` | Waiting for a preferred charity | Orange | "{asked} asked, {declined} can't make it" (just "{asked} asked" when 0 declined) |
| `ANY_NEARBY` | Any nearby charity | Grey | No preferred charity chosen |
| `OPENED_TO_ALL` | Any nearby charity | Grey | No preferred charity accepted |
| `CLOSED` | (no chip) | — | — |

### 7.6 One-time chilled-food popup (app, charity — X9)
1. **Who** (only these people "can answer" a site):
   - **Organisation level:** charity org `SUPER_ADMIN` / `ORG_ADMIN` (`OrgMemeberShip.orgRole`) can answer
     **every site** of their charity.
   - **Site level:** a user with `siteAccess.siteRole = SITE_ADMIN` on a charity site can answer **that
     site only**.
   - **Multi-site charities:** **both** levels get the popup. The head-office admin sees all unanswered
     sites, and each site admin sees only their own site. **Whoever answers first settles that site.** It
     then disappears from everyone's popup (the head office's list just gets shorter).
   - `STAFF` and `DRIVER` site users, hosts, site-only business users and farmers never see it.
2. **When:** on app open or login, once the main navigation is ready, if `GET /consolidated/charity/chilled-food`
   returns at least one site the user can edit whose `acceptsChilledFood` is null. Don't show it over the
   login or onboarding screens. If a push deep link opened the app, show it after that screen loads.
3. **Never again:** answers are saved on the **server per site**. Once every site the user can edit is
   answered, the popup never shows again, for any user of that charity, on any device. If someone
   else answered on another device, the next check returns nothing and the popup doesn't show.
4. **Not skippable:** there is no close button, no tap-outside dismiss, and Android back does nothing. It closes
   only after a successful save.
5. **Custom modal** (app design system, not a native Alert):
   - Title: "Can you take chilled food?"
   - Body: "Hosts see this when choosing a charity to collect their food. You can change it later in
     site settings."
   - **One site:** two large buttons, **Yes, we have a fridge** and **No fridge**. One tap saves and closes.
   - **Several sites:** one row per unanswered site (name + suburb) with a Yes / No segmented
     control. Above the rows: "Apply to all sites: Yes · No". The **Save** button is enabled once every row
     is answered.
   - States: saving spinner. On a save error: "Couldn't save. Try again." The modal stays open with the answers kept.
6. Changing it later: the site settings screen has an "Accepts chilled food" switch per site (with the same
   help text).

---

## 8. Edge cases (from the brief)
| Case | Behaviour |
|---|---|
| A chosen charity is suspended, deactivated or its pickup distance changes before the collection | The sweep re-checks eligibility for `WAITING`/`ACCEPTED` collections. It closes the invitation (`INELIGIBLE`) and tells the host and the charity. If it was the accepted one → back to `WAITING` and re-invite non-declined charities (BR9 logic). If none remain → fallback `NONE_ELIGIBLE`. |
| The host saves less than an hour before the list-by time | Warning (§7.1.11), but saving is still allowed |
| A charity accepts after the fallback fired | `409 PC_INVITATION_CLOSED` with `reason: "OPENED_TO_ALL"` and `listingId` (if published). The app shows "This collection is now open to all nearby charities" with a link to the listing |
| A charity accepts after another accepted | `409 PC_INVITATION_CLOSED` with `reason: "ANOTHER_ACCEPTED"`. The app shows "Another charity is collecting this time" (BR5, AC5) |
| No eligible charities exist for the collection point | Preferred option disabled with an explanation (§7.1.10). The API rejects `PREFERRED_FIRST` with `PC_CHARITY_NOT_ELIGIBLE` |
| The collection is cancelled | All open invitations close (`CANCELLED`) and everyone invited or accepted is notified |

---

## 9. API contract (prefix `/api/v1/consolidated`, JWT required)
New error codes in `consolidated.errors.ts`:
- `PC_TOO_MANY_CHARITIES` (400)
- `PC_DUPLICATE_CHARITY_ORG` (400)
- `PC_CHARITY_NOT_ELIGIBLE` (400, with `siteIds`)
- `PC_CHARITIES_REQUIRED` (400)
- `PC_LOCKED` (409)
- `PC_INVITATION_CLOSED` (409, with `reason` and `listingId?`)
- `PC_NOT_YOUR_INVITATION` (403)
- `PC_NOT_YOUR_SITE` (403)

`CharityRef = { siteId, orgId, name, suburb, distanceKm, acceptsChilledFood: boolean|null }`

### 9.1 Host: charity options (picker, BR1, BR2, BR12)
`GET /groups/:groupId/charity-options?pointId=&q=&siteIds=812,640` (requires BR13 permission)
```json
{
  "pointId": 12,
  "eligibleCount": 4,
  "collectedBefore": [ { "siteId": 812, "orgId": 301, "name": "Thankful Foundation", "suburb": "Port Melbourne", "distanceKm": 0.2, "acceptsChilledFood": true } ],
  "nearby":          [ { "siteId": 990, "orgId": 350, "name": "Example Food Relief", "suburb": "South Melbourne", "distanceKm": 3.8, "acceptsChilledFood": false } ],
  "selected":        [ { "siteId": 812, "eligible": true }, { "siteId": 640, "eligible": false, "reason": "OUT_OF_RANGE" } ]
}
```
- `pointId` defaults to the group's first active point.
- Both lists contain only eligible charities, sorted by distance. A site never appears in both.
- `q` filters by name or suburb (case-insensitive). The search stays within eligible charities.
- `selected` is present only when `siteIds` is given. It is used for the BR12 re-check and the edit
  re-check. `reason` is one of `OUT_OF_RANGE`, `INACTIVE`, `NOT_A_CHARITY`, `NOT_FOUND`.
- "Collected from you before" = charity orgs with a `FoodClaim` in status `COLLECTED` (or later) on a
  listing whose site is any site of the group (including the host site). It is shown as that org's
  nearest eligible site.

### 9.2 Host: schedule, collection, group
- **Create** `POST /groups/:groupId/schedules` and **series edit** `PATCH /schedules/:id` take these
  optional fields:
  ```json
  { "collectorMode": "PREFERRED_FIRST", "preferredCharitySiteIds": [812, 640], "rememberForGroup": true }
  ```
  - Omitted `collectorMode`: `ANY_NEARBY` on create, unchanged on edit.
  - `rememberForGroup: true` stores the list on the group. `false` with `PREFERRED_FIRST` clears the group's list. It is ignored for `ANY_NEARBY`.
  - The server re-validates BR1, BR2 and BR3 and returns `PC_CHARITY_NOT_ELIGIBLE` for failures.
- **Occurrence edit** `PATCH /collections/:id` accepts `collectorMode` and `preferredCharitySiteIds`.
  §6.4 applies. For BR10 changes (date/window/point), the response includes
  `removedCharities: CharityRef[]` (the charities dropped as ineligible).
- **Schedule** `GET /schedules/:id` adds `collectorMode` and `preferredCharities: CharityRef[]`.
- **Group** `GET /groups/:id` adds `preferredCharities: CharityRef[]`, with distance from the first active
  point. Eligibility is re-checked by the form through §9.1 `siteIds`.

### 9.3 Host: actions
| Method | Path | Rule | Result |
|---|---|---|---|
| POST | `/collections/:id/offer-to-everyone` | BR8, AC8. Stage must be `WAITING`. An idempotent repeat while `OPENED_TO_ALL` → 200 | dashboard payload |
| POST | `/collections/:id/release` | X2. **Host-only release.** Stage must be `EXCLUSIVE`. An idempotent repeat → 200 | dashboard payload |
| POST | `/collections/:id/charity-heads-up` (existing) | X8: `409 PC_LOCKED` while `WAITING`/`ACCEPTED` | — |

### 9.4 Host: views
**Dashboard** `GET /collections/:id` adds:
```json
{
  "collectorMode": "PREFERRED_FIRST",
  "preferredStatus": "WAITING",
  "offer": { "stage": "WAITING", "listByAt": "2026-12-15T02:30:00Z", "exclusiveUntil": null,
             "openedToAllAt": null, "openedToAllReason": null },
  "invitations": [
    { "id": 51, "charity": { "siteId": 640, "orgId": 290, "name": "Thankful Charity", "suburb": "Port Melbourne", "distanceKm": 1.1, "acceptsChilledFood": true },
      "rank": 2, "status": "DECLINED", "closedReason": null, "respondedAt": "2026-12-12T01:00:00Z" },
    { "id": 50, "charity": { "siteId": 812, "orgId": 301, "name": "Thankful Foundation", "suburb": "Port Melbourne", "distanceKm": 0.2, "acceptsChilledFood": true },
      "rank": 1, "status": "PENDING", "closedReason": null, "respondedAt": null }
  ],
  "acceptedCharity": null,
  "claim": { "…existing": "…", "charitySiteId": 812, "charityPhone": "+61400000000" }
}
```
- `invitations` holds the current round only, sorted by `rank`. It is `[]` for `ANY_NEARBY`.
- `acceptedCharity` = `CharityRef & { phone }` while `ACCEPTED`/`EXCLUSIVE`, otherwise null.
- The phone fields follow X5.

**List** `GET /collections?tab=overdue|active|upcoming|past` items add:
```json
{ "collectorMode": "PREFERRED_FIRST",
  "charitySummary": { "stage": "WAITING", "charityName": null, "asked": 2, "declined": 1, "pending": 1 } }
```

### 9.5 Charity: invitations (charity users with access to the invitation's charity site or org)
| Method | Path | Notes |
|---|---|---|
| GET | `/charity/invitations?status=open\|all` | `open` (the default) = `PENDING`/`ACCEPTED` whose collection isn't claimed or closed. Newest pickup first. Includes `pendingCount` |
| GET | `/charity/invitations/:id` | detail below |
| POST | `/charity/invitations/:id/accept` | BR5. 409 `PC_INVITATION_CLOSED` (+ `reason`, `listingId?`) |
| POST | `/charity/invitations/:id/decline` | from `PENDING` only |
| POST | `/charity/invitations/:id/withdraw` | BR9. From `ACCEPTED`, before claiming |

```json
{
  "id": 50, "status": "PENDING", "closedReason": null,
  "hostName": "Thankful",
  "pickupStartAt": "2026-12-15T03:15:00Z", "pickupEndAt": "2026-12-15T04:15:00Z",
  "timezone": "Australia/Melbourne",
  "point": { "name": "Loading dock A", "address": "137 Beach Street, Port Melbourne" },
  "siteCount": 4,
  "listByAt": "2026-12-15T02:30:00Z",
  "otherCharitiesAsked": 1,
  "stage": "WAITING",
  "listingId": null, "claimId": null, "replacedByInvitationId": null,
  "canAccept": true, "canDecline": true, "canWithdraw": false
}
```
- `hostName` = the host business organisation's name. Never outlet names.
- `listingId` is set when `stage` is `EXCLUSIVE` and this charity accepted, or when `OPENED_TO_ALL` and
  published (and the caller didn't decline, X3).
- `replacedByInvitationId` is set on `REISSUED` invitations.

### 9.6 Charity: chilled-food setting (X9, §7.6)
| Method | Path | Notes |
|---|---|---|
| GET | `/charity/chilled-food` | Sites the **caller can answer** (§7.6.1) whose `acceptsChilledFood` is null: `{ "pending": [ { "siteId": 812, "name": "Thankful Foundation", "suburb": "Port Melbourne" } ] }`. Org admins get all of their charity's pending sites; a site admin gets only their own site. `[]` for everyone else. |
| PUT | `/charity/chilled-food` | Body `{ "sites": [ { "siteId": 812, "acceptsChilledFood": true } ] }`, boolean only. Every `siteId` must be a site the caller can answer (else 403 `PC_NOT_YOUR_SITE`, nothing saved). **First answer wins**: a site that someone else already answered is skipped, not overwritten. Returns the updated `pending` list. Audited. |
- The existing charity site update endpoint (B1 finds it) also accepts `acceptsChilledFood: boolean`, and the
  site GET returns it. That's the settings switch, which can overwrite a previous answer on purpose.
- "Can answer" = org `SUPER_ADMIN`/`ORG_ADMIN` of the site's charity org, or `SITE_ADMIN` of that site.
  Implement it as one helper and reuse it for both endpoints.

### 9.7 Existing endpoints that change
| Endpoint | Change |
|---|---|
| `POST /collections/:id/publish` | X1 exclusive when `ACCEPTED`. If still `WAITING` (closed early, or the sweep hasn't run yet), apply the BR7 fallback first in the same transaction, then publish normally |
| `POST /collections/:id/reopen` | never reverts `OPENED_TO_ALL`. While `WAITING`, the list-by time moves with `reopenedUntil` |
| `POST /collections/:id/cancel` | closes invitations (`CANCELLED`) and notifies |
| `GET /food-listings/nearby`, `GET /food-listings/:id`, `POST /claims`, new-listing alert worker | X1 exclusivity (existing helpers) + X3 decliner hiding |

---

## 10. Sweep (existing 5-minute `consolidated.sweep`)
All steps are idempotent and stamp-guarded.
1. `generate` (existing): creates invitations for new `PREFERRED_FIRST` collections in the same
   transaction (BR4). It re-checks eligibility first, so ineligible charities are skipped and the host
   is told.
2. **`preferredEligibility`** (new): `WAITING`/`ACCEPTED` collections → §8 first row.
3. **`preferredReminder`** (new): `PENDING` invitations with `sentAt <= now - 24h`, list-by time `> now`,
   `reminderSentAt` null, and the list-by time more than 24 h after `sentAt` → reminder push (X7).
4. **`preferredFallback`** (new, after `closed`): `WAITING` with list-by time `<= now` → fallback
   `LIST_BY_TIME` (BR7, AC6).
5. **`exclusiveClaimReminder`** (new, X2): `EXCLUSIVE`, unclaimed, `pickupStartAt - 30 min <= now`,
   `claimReminderAt` null → push `PICKUP_INVITATION_CLAIM_REMINDER` to the accepted charity.
6. **`exclusiveUnclaimedAlert`** (new, X2): `EXCLUSIVE`, unclaimed, `pickupStartAt <= now`,
   `unclaimedHostAlertAt` null → push `CONSOLIDATED_CHARITY_NOT_CLAIMED` to the host. **There is no
   automatic release.** It stays exclusive until the host releases it, or the collection expires
   through the existing `expire` step.

## 11. Notifications (brief table + extras)
Every notification is a **push plus an entry in Updates**, and tapping it opens the relevant screen. Updates
entries are derived from invitation and collection state:
- **Charity:** the invitation list in the charity Updates screen.
- **Host:** the consolidated updates section, which uses `charitySummary` and the latest event.

Push via `ConsolidatedNotifierService.push` (`targetApp: 'business'`).

| Trigger | Recipient | `data.type` | Message |
|---|---|---|---|
| Collection saved/generated with preferred charities | each invited charity | `PICKUP_INVITATION` | "{Host} has asked you to collect on {date}, {time}. Can you collect?" |
| No reply 24 h after inviting (list-by time > 24 h away) | charities yet to reply | `PICKUP_INVITATION_REMINDER` | "Reminder: {Host} has asked you to collect on {date}, {time}. Can you collect?" |
| A charity accepts | host | `CONSOLIDATED_CHARITY_ACCEPTED` | "{Charity} will collect on {date}, {time}" |
| A charity accepts | other invited charities | `PICKUP_INVITATION_CLOSED` | "Another charity is collecting this time" |
| A charity declines | host | `CONSOLIDATED_CHARITY_DECLINED` | "{Charity} can't make it on {date}" |
| Fallback (list-by time, all declined, none eligible) | host | `CONSOLIDATED_OPENED_TO_ALL` | "No preferred charity accepted. {Date}'s collection is now open to all nearby charities" (**not sent when the host triggered it**) |
| Fallback | eligible nearby charities | existing `new_listing_nearby` | Sent by the existing publish flow when the listing goes live. **Never when invitations go out** (AC4) |
| Host changes the collection (BR10) | invited and accepted charities | `PICKUP_INVITATION` (new round) | "{Host} changed the collection on {date}: {what changed}. Can you still collect?" |
| Host cancels, or switches to any nearby (BR11), or removes a charity | affected charities | `PICKUP_INVITATION_CANCELLED` | "{Host} cancelled the collection on {date}" / "{Host} no longer needs you on {date}" |
| Accepted charity withdraws | host | `CONSOLIDATED_CHARITY_WITHDRAWN` | "{Charity} can no longer collect" + "We've asked your other charities again." or "It's now open to all nearby charities." |
| Charity dropped as ineligible | host | `CONSOLIDATED_CHARITY_REMOVED` | "{Charity} can't collect on {date} any more, so we removed them." |
| X1 exclusive publish (claim reminder 1) | accepted charity | `PICKUP_INVITATION_READY` | "The food list for {date} is ready. Claim it before {pickup start}." |
| X2: unclaimed 30 min before pickup start (claim reminder 2) | accepted charity | `PICKUP_INVITATION_CLAIM_REMINDER` | "Please claim {Host}'s collection now, or they may offer it to everyone." |
| X2: unclaimed at pickup start | host | `CONSOLIDATED_CHARITY_NOT_CLAIMED` | "{Charity} hasn't claimed {date}'s collection yet. Call them, or release it to every nearby charity." |
| X2: host taps Release to everyone | accepted charity | `PICKUP_INVITATION_CLOSED` | "{Host} has offered this collection to every nearby charity." |
| BR9: withdrawal after publish (auto release) | host | `CONSOLIDATED_RELEASED` | "{Charity} can no longer collect. It's now open to all nearby charities." |

Data: charity pushes carry `{ type, invitationId, listingId? }`. Host pushes carry `{ type, collectionId }`. The app
lower-cases `type`.

## 12. Acceptance criteria (from the brief; every milestone's tests trace back here)
| ID | Given / when | Then |
|---|---|---|
| AC1 | A host opens Schedule Collection with no saved preference | Who should collect? shows both options in one card, Preferred charities first on top, Any nearby charity selected |
| AC2 | The host selects Preferred charities first with none chosen | The picker opens, showing only charities whose own pickup distance covers the collection point |
| AC3 | The host has chosen 3 charities | All other checkboxes are disabled |
| AC4 | The host saves with 2 preferred charities | Both receive an invitation at the same time; no general listing alert is sent |
| AC5 | Two charities tap Yes at the same moment | Exactly one is recorded as the collector; the other sees "Another charity is collecting this time" |
| AC6 | No charity has accepted by the list-by time | The collection opens to all eligible nearby charities and the host is notified |
| AC7 | All invited charities decline | The fallback fires immediately, without waiting for the list-by time |
| AC8 | The host taps Offer to everyone now and confirms | Open invitations close and the collection opens to all nearby charities |
| AC9 | The host changes the collection point to one outside a chosen charity's distance | That charity is removed, the host is told, and the remaining invitations are resent |
| AC10 | Remember for this group was ticked | The next collection for the group shows the compact remembered card (S7) |
| AC11 | Any collection state | The Consolidated Collections list shows the right chip and sub-line (S8) |
| AC12 | A recurring collection with preferred charities | Each date has its own invitations and acceptance |

## 13. Decisions & assumptions (product owner, Dec 2026)
1. Recurring: accept per date (BR4; brief open decision 1).
2. Pre-select Preferred when the group has remembered charities (brief open decision 3).
3. Reminder 24 h and late-save warning 60 min are constants (X7; brief open decision 4).
4. Preferred lists are **not** shared with Connections in v1 (brief open decision 5). The picker is
   built as a reusable component.
5. Invitation content stays as in S4. Estimated weight and categories are a possible follow-up (brief open decision 2).
6. BR10 resets accepted invitations as well, and the host is warned first.
7. X1/X2: exclusive publish to the accepted charity. **Release is host-only**: no time-based auto release,
   to avoid clashing with a late charity. The charity gets 2 claim reminders (on publish, and 30 min
   before pickup start), and the host is alerted at pickup start. The only automatic release is when the
   accepted charity withdraws after publish.
8. X3: decliners never see the collection.
9. X9: chilled-food capability is a new **per-site** charity field. It's collected by a one-time,
   non-skippable popup shown to charity org admins (all sites, with "Apply to all") **and** to each site's
   `SITE_ADMIN` (own site only). The first answer per site wins. It's stored on the server so it's never asked again. Unanswered charities stay
   eligible and show distance only.
10. Publishing stays manual, as today. The fallback returns the collection to the standard flow.
11. Remember unticked while saving with Preferred = forget the group's list.
12. The enterprise web is host-only. The mobile app has host and charity.
