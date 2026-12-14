<!-- Synced copy of ~/Documents/saveful/savers-milestones/CLIENT_QUESTIONS.md. Edit the master, then run scripts/sync-docs.sh. -->

# Client questions (blockers)

Sent to the client on WhatsApp (Dec 2026). When an answer arrives: record it here, update the milestones it
unblocks, run `scripts/sync-docs.sh`.

## Answered (Dec 2026)

Client's opening note on billing: "Yes for multi. For enterprise we will need to combine all sites. We'll also need to
allow for a special billing code for each site, for us to fill in at set up."

| # | Question | Brief | Client answer (verbatim) | What we did |
|---|---|---|---|---|
| 1 | Businesses already on a plan: move to module billing straight away, or only when they choose? | §21.2 | "Only when they choose" | R-MOD-06; S16 task 3 (opt-in, PLAN stays default) |
| 2 | Charge at the start or the end of the month? | §21.2 | "Start, if they upgrade in the middle they pay for the extra immediately and get access straight away. If they downgrade in the middle they do not get refund and it switches at the end of the month they have paid" | R-MOD-06; S16 tasks 4–6 (upgrade prorated now, downgrade scheduled to the 1st) |
| — | One invoice for all sites; billing code per site | §21.2 | (opening note above) | S16 tasks 1, 2, 6; PF5 billing code field |
| 3 | What happens when a monthly payment fails? | §21.2 | "Send notification re payment failed and check card details." | R-MOD-07; S16 task 7 |
| 4 | What should "Marketplace communications" let the team do? | §24 | "We can send messages and will develop a series of comms" | Still unclear who receives them and how: **Q6** |
| 5 | What is a department and who sets them up? | §13.4 | "In enterprise we call them Groups and Clusters already. In enterprise these are set up by us and/or enterprise admin" | R-RPT-14: reuse existing `EnterpriseGroup` / `Cluster` / `Territory`; filters in S12, PB1, PF1; snapshots in S5, S7 |

## Still open

| # | Question | Blocks | Our default if no answer | Answer |
|---|---|---|---|---|
| 6 | Marketplace communications: who receives the messages (businesses, app customers, or both) and how (email, app notification, in-app message)? | Admin communications tasks (not written yet) | Nothing built until answered | ⏳ |
| 7 | Mid-month upgrade: charge only for the days left in the month, or the full monthly price? | S16 task 4 | Days left (prorated), the same as plan upgrades work today | ⏳ (confirm only) |

## Needed from the client

The client asked "what specifically do you need and when?". Our answer:

| Item | Exactly what | When | Blocks | Status |
|---|---|---|---|---|
| Stripe Connect | Invite our developer as a **Developer** (or Administrator) team member on the Saveful Stripe account; turn on **Connect** (Express accounts) in Settings → Connect; complete the platform profile. We work in **test mode** first; live keys only at launch. | Before svforb S4 (soon after S0–S3) | S4, S7, S8, S16 | ⏳ |
| Apple Developer account | Add our developer to the Saveful **Apple Developer** team with the **Admin** or **App Manager** role, so we can create the Apple Pay merchant ID and certificate for the app. | Before saveful-app A0 / A4 | A0, A4 | ⏳ |

Everything else in `NEEDS_FROM_OTHERS.md` is needed before launch, not before coding.
