# Preferred Charities — QA checklist

> An identical copy is in all three repos. Every row cites the brief's acceptance criteria (AC),
> business rules (BR) or our decisions (X) from `SPEC.md`. Tick rows in the copy of the repo you are testing.

## Test setup
- **Host**: a business org with a consolidated group, 2+ accepted sites and **two** collection points: point P1, and point P2 far from charity C.
- **Charities**:
  - A, B, C are within their own pickup distance of P1. C's distance does **not** cover P2.
  - D is nearby but never picked.
  - E is outside its own distance of P1, so it must never appear.
  - F is deactivated or suspended.
  - A has a completed collection from a group site, so it appears in "Collected from you before".
  - A sets "accepts chilled food" = yes, B = no, C unset.
- **Timing**: schedule one-off collections a few minutes ahead, so the 5-minute sweep moves them through their states. For the 24 h reminder, set the times in the database or ask the backend developer to shift `sentAt`.
- **Devices**: run the app logged in as charity A on one device and charity B on another. The host uses the web and an app device.

---

## 1. Backend (curl / Postman)

| ✓ | Ref | Check |
|---|---|---|
| ☐ | BR1, AC2 | `charity-options` for P1: A in `collectedBefore`; B, C, D in `nearby`; E and F absent. Sorted by distance, with no site in both lists. `q` (name or suburb) searches only eligible charities. |
| ☐ | X9 | `acceptsChilledFood` is `true` for A, `false` for B and `null` for C. A charity can change it through the site update endpoint. |
| ☐ | X9 | `GET /charity/chilled-food`: a multi-site charity's org admin → all unanswered sites. One site's `SITE_ADMIN` → only that site. Staff, driver, host → `[]`. `PUT` with another org's site → 403 `PC_NOT_YOUR_SITE`, and nothing is saved. |
| ☐ | X9 | First answer wins: the site admin answers site 1, then the org admin's pending list no longer has site 1, and a later org-admin `PUT` for site 1 doesn't overwrite it. |
| ☐ | BR12 | `charity-options?siteIds=` returns `selected` with `eligible` and `reason` per site. |
| ☐ | BR3 | 4 charities → `PC_TOO_MANY_CHARITIES`. Two sites of one org → `PC_DUPLICATE_CHARITY_ORG`. E → `PC_CHARITY_NOT_ELIGIBLE`. Preferred with `[]` → `PC_CHARITIES_REQUIRED`. |
| ☐ | BR13 | A user without schedule permission → 403 on options, schedule and offer/release. |
| ☐ | AC4, BR4 | Save a one-off with A and B → 2 `PENDING` invitations and 2 `PICKUP_INVITATION` pushes at the same time. **No** `new_listing_nearby` and no heads-up. |
| ☐ | X8 | `charity-heads-up` while `WAITING` → 409 `PC_LOCKED`. |
| ☐ | AC12 | A recurring daily series → each generated date has its own invitations. Re-running the sweep creates no duplicates. Accepting one date doesn't affect another. |
| ☐ | AC5, BR5 | A and B accept at the same moment (two parallel curls) → exactly one is `ACCEPTED`, and the other gets 409 `PC_INVITATION_CLOSED` with `reason: ANOTHER_ACCEPTED`. |
| ☐ | BR6, US8 | After A accepts: B's invitation is `CLOSED(ANOTHER_ACCEPTED)`, B gets "Another charity is collecting this time", and the host gets "{A} will collect on…". |
| ☐ | AC7, BR8 | A and B both decline → fallback straight away (`ALL_DECLINED`), and the host gets "No preferred charity accepted…". |
| ☐ | AC6, BR7 | No reply by the list-by time → after the sweep, `OPENED_TO_ALL` (`LIST_BY_TIME`) and the host is notified **once**. |
| ☐ | AC8, BR8 | `offer-to-everyone` while `WAITING` → open invitations close and it is `OPENED_TO_ALL` (`HOST_OFFERED`). **No** host push. A second call → 200. While `ACCEPTED` → 409. |
| ☐ | X7 | A `PENDING` invitation 24 h old with the list-by time more than 24 h away → one reminder. A list-by time less than 24 h after sending → no reminder. |
| ☐ | §8 | Accepting after the fallback → 409 `reason: OPENED_TO_ALL`, plus `listingId` once published. |
| ☐ | BR9 | A accepts, then withdraws before the list-by time → B (closed `ANOTHER_ACCEPTED`) is `PENDING` again and re-invited, and the host is told. If no-one is left → fallback `CHARITY_WITHDREW`. A withdrawal after the list-by time → fallback straight away. |
| ☐ | AC9, BR10 | Change the collection to P2 while A is accepted → round 2: C is removed (in `removedCharities`) and the host is told. A and B (non-declined) get new-round invitations. The old ones are `CLOSED(REISSUED)` with `replacedByInvitationId`. |
| ☐ | BR10 | Changing the date or pickup window → the same reissue happens. |
| ☐ | BR11 | Switching to any nearby after saving → all open invitations `CLOSED(SWITCHED_TO_ANY)` and the charities are notified. |
| ☐ | §8 | Deactivate the accepted charity (A) → the sweep removes it, the host is told, and the others are re-invited. Deactivate everyone → fallback `NONE_ELIGIBLE`. |
| ☐ | §8 | Cancel the collection → every invited or accepted charity's invitation is `CLOSED(CANCELLED)` and they are notified. |
| ☐ | X1 | Publish with A accepted → the listing is exclusive to A, and A gets "Ready to claim". D can't see or claim it. A can claim it. |
| ☐ | X1 | Publish while still `WAITING` (closed early) → it falls back first, then publishes normally to everyone. |
| ☐ | X2 | A hasn't claimed: 30 min before pickup start A gets **one** claim reminder. At pickup start the host gets **one** "{A} hasn't claimed yet" alert. The listing is **still exclusive afterwards**, with no automatic release. |
| ☐ | X2 | The host calls `release` → it is open to everyone (`HOST_OFFERED`), A is notified, and D can claim. A second call → 200. |
| ☐ | X2, BR9 | A withdraws after publish → it is released automatically (`CHARITY_WITHDREW`) and the host is notified. |
| ☐ | X3 | B declined, and the collection was later opened or released → B can't see it in nearby or detail (404), B's claim → 403, and B gets no new-listing alert. C (never replied) can claim. |
| ☐ | X4 | `tab=overdue` includes a `PUBLISHED` collection whose pickup has started, and a `CLAIMED` collection whose pickup has ended. Neither appears in `active`. |
| ☐ | X5 | The charity's phone is returned only after that charity accepts or claims. |
| ☐ | X6 | Changing charities after publish → 409 `PC_LOCKED`. |
| ☐ | Audit | Every invitation, reply, reissue, removal, fallback and release appears in `GET /collections/:id/audit` with actor and time. |
| ☐ | Regression | An `ANY_NEARBY` collection publishes and is claimed exactly as before. |
| ☐ | Privacy | The invitation JSON has `hostName` and `siteCount`, and no outlet names. |

## 2. Enterprise web (host only — Claude in Chrome, desktop + 375 px)

| ✓ | Ref | Check |
|---|---|---|
| ☐ | AC1 | **Who should collect?** sits after "Drop-off window & deadline" and before "Participating sites". There is one white card, Preferred on top, and Any nearby selected. The selected option has a green border and tint. |
| ☐ | AC2 | Choosing Preferred with none chosen opens **Choose charities** straight away. Only eligible charities show; E and F are absent. There is no radius line. |
| ☐ | S2 | The picker shows the search box and the helper text, then "Collected from you before" and "Also nearby", each sorted by distance. Rows show "0.2 km, chilled food OK" / "no fridge" / distance only. |
| ☐ | AC3 | With 3 selected, the other checkboxes are disabled. |
| ☐ | S2 | The button reads Use 1 charity / Use N charities, or **Use any nearby charity** when none are selected, which reverts the form. |
| ☐ | S3 | With charities chosen: name and distance rows, **Change charities**, "If nobody accepts by {list-by}, …" (updates live when the time changes), and **Remember for this group** ticked by default. |
| ☐ | S3 | Switching to Any nearby collapses the section but keeps the charities. Switching back shows them again. |
| ☐ | §7.1 | Preferred with 0 charities → inline error and no request. When the list-by time is less than 60 min away, the late warning shows. When no eligible charities exist, Preferred is disabled with an explanation. |
| ☐ | AC10 | Save with Remember ticked → schedule again for the same group → the compact card (names + "Asked first, then any nearby charity" + **Change**). Preferred is pre-selected. |
| ☐ | BR12 | Make a remembered charity ineligible → the next form drops it and shows the removal notice. |
| ☐ | BR10 | Editing an occurrence's time or point with an accepted charity → warning confirm. After saving, any removed charities are shown. |
| ☐ | X6 | After publish, the section is read-only with a reason. |
| ☐ | US4, S5 | The dashboard while waiting shows **Waiting for a charity**, the pickup window, and pills: **No reply yet** / **Not this time** / **Accepted**. The fallback line shows the list-by time. |
| ☐ | AC8 | **Offer to everyone now** → confirm → the `HOST_OFFERED` sentence. |
| ☐ | S5, X5 | After acceptance: **{Charity} will collect**, the pickup window, and **Call** (`tel:`) and **Message** (`sms:`). |
| ☐ | X2 | Exclusive and unclaimed after pickup start: the "{Charity} hasn't claimed yet" notice + **Release to everyone** (the confirm warns they may be on the way) → open to all. |
| ☐ | AC11 | The list has tabs Overdue · Active · Upcoming · Past. The chips: green "{Charity} will collect / Accepted", orange "Waiting for a preferred charity / 2 asked, 1 can't make it", grey "Any nearby charity / No preferred charity chosen". |
| ☐ | Quality | No console errors; request bodies match SPEC §9; loading, empty and error states work; it works at 375 px and on desktop. |

## 3. Mobile app (host and charity)

| ✓ | Ref | Check |
|---|---|---|
| ☐ | US6, AC4 | Charity A gets the "Can you collect?" push. Tapping it opens S4 (not the host dashboard). The invitation is also listed in A's **Updates** with a pending count. |
| ☐ | S4 | When / Where / From "{n} sites, one pickup" / Food line. "{Host} has also asked one other charity…" shows. There are no outlet names. |
| ☐ | US7 | **Yes, we'll collect** and **Not this time** each take one tap. The buttons show loading. |
| ☐ | US8, AC5 | When B taps Yes after A → "Another charity is collecting this time" and both buttons are removed. |
| ☐ | §8 | Tapping Yes after the fallback → "This collection is now open to all nearby charities", with a link to the listing. |
| ☐ | BR9 | **Can't make it anymore** → confirm → the host is notified and B is re-invited. |
| ☐ | BR10 | Host changes the point → A's old invitation shows "The details changed", with a link to the new one. A push arrives for the new round. |
| ☐ | X1, X2 | After the host publishes: A gets "Ready to claim" → **View and claim** → the existing claim flow completes. When A doesn't claim, A gets the second reminder 30 min before pickup start. |
| ☐ | X3 | B, who declined, never sees the listing on Map or Discover, even after release. |
| ☐ | X9 | **Single-site charity**, not answered yet: on app open the "Can you take chilled food?" popup shows. It has no close button, tapping outside does nothing and Android back does nothing. One tap saves and closes it. |
| ☐ | X9 | **Multi-site charity, head office** (org admin): one popup lists every unanswered site. "Apply to all sites" works, and so do per-row changes. Save is disabled until every row is answered. |
| ☐ | X9 | **Multi-site charity, individual site** (`SITE_ADMIN` of site 1): the popup shows **only site 1**. After they answer, the head office's popup no longer lists site 1. If the head office answers everything first, the site admin gets no popup. |
| ☐ | X9 | After answering: relaunching shows no popup, and opening on a second device or as another admin of that charity shows no popup. |
| ☐ | X9 | Staff, drivers, hosts, site-only users and farmers never see the popup. |
| ☐ | X9 | A save error (go offline) shows "Couldn't save. Try again." and keeps the answers. |
| ☐ | X9 | Site settings have a per-site "Accepts chilled food" switch. A change shows in the host's picker ("chilled food OK" / "no fridge"). An unanswered charity shows distance only and can still be chosen. |
| ☐ | Host | Every row of §2 also passes on the app's host screens: form, picker, dashboard, list. |
| ☐ | Host push | Accepted, declined, withdrawn, removed, fallback, not-claimed alert: each opens the collection dashboard. Each also appears in the host Updates. |
| ☐ | Push | Every new push type routes correctly from killed, background and foreground states. |
| ☐ | Roles | Site-only users and farmers see no new UI. Existing flows are unchanged. |

## Sign-off
| Area | Tester | Date | Result |
|---|---|---|---|
| Backend | | | |
| Enterprise web | | | |
| Mobile app | | | |
