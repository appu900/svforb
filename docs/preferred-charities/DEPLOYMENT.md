# Preferred Charities — Deployment Notes (backend)

Read this before deploying the Preferred charities backend (SPEC v2, milestones B1–B8).

## 1. Migration

| | |
|---|---|
| Name | `20261212000000_consolidated_preferred_charities` |
| File | `prisma/migrations/20261212000000_consolidated_preferred_charities/migration.sql` |
| Kind | **Additive only.** 5 new enums, new columns with defaults or nulls, 1 new table, new indexes and foreign keys. Nothing is renamed, dropped or rewritten. |

What it adds:
- Enums `ConsolidatedCollectorMode`, `ConsolidatedPreferredStatus`, `ConsolidatedOpenToAllReason`,
  `ConsolidatedInvitationStatus`, `ConsolidatedInvitationClosedReason`.
- `sites.acceptsChilledFood` (nullable, X9).
- `consolidated_groups.preferredCharitySiteIds` (default `{}`).
- `consolidated_schedules.collectorMode` (default `ANY_NEARBY`), `preferredCharitySiteIds` (default `{}`).
- `consolidated_collections`: `collectorMode` (default `ANY_NEARBY`), `preferredCharitySiteIds`,
  `preferredStatus`, `openedToAllAt`, `openedToAllReason`, `invitationRound` (default 1),
  `acceptedInvitationId` (unique, FK → invitations, `ON DELETE SET NULL`), `exclusiveReleasedAt`,
  `claimReminderAt`, `unclaimedHostAlertAt`.
- Table `consolidated_charity_invitations` (FK → collection `CASCADE`, → organisation and site `CASCADE`),
  with unique `(collectionId, round, charitySiteId)` and `(collectionId, round, charityOrgId)`.

**Existing data:** every existing collection and schedule becomes `ANY_NEARBY` with a null
`preferredStatus`, so behaviour is exactly as before. Every charity site starts with
`acceptsChilledFood = NULL`, so the one-time chilled-food popup (X9) shows once for its admins.

The SQL was written by hand and checked line by line against an offline
`prisma migrate diff --from-schema <previous schema> --to-schema prisma/schema.prisma`, which
needs no database. It has **not** been applied to any database.

## 2. Deploy order
1. `npx prisma migrate deploy` against the target database, **before** the code deploy (or as part
   of it). The new code reads the new columns from its first request, and the 5-minute sweep
   starts using them on boot.
2. Deploy the backend.
3. Then the enterprise web (E1–E5) and the app (A1–A6). Old app builds keep working, because every
   API change is additive.

No environment variables are added. The feature lives under the existing Consolidated Collections
switch (`CONSOLIDATED_ENABLED`).

## 3. Rollback
Roll back the code first. The old code ignores the new columns, so the database can stay migrated.
Only if the schema itself must go, run this in **reverse order**. It deletes every invitation and
preferred-charity setting:

```sql
BEGIN;
ALTER TABLE "consolidated_charity_invitations" DROP CONSTRAINT "consolidated_charity_invitations_charitySiteId_fkey";
ALTER TABLE "consolidated_charity_invitations" DROP CONSTRAINT "consolidated_charity_invitations_charityOrgId_fkey";
ALTER TABLE "consolidated_charity_invitations" DROP CONSTRAINT "consolidated_charity_invitations_collectionId_fkey";
ALTER TABLE "consolidated_collections" DROP CONSTRAINT "consolidated_collections_acceptedInvitationId_fkey";
DROP INDEX "consolidated_collections_preferredStatus_idx";
DROP INDEX "consolidated_collections_acceptedInvitationId_key";
DROP TABLE "consolidated_charity_invitations";
ALTER TABLE "consolidated_collections"
  DROP COLUMN "acceptedInvitationId",
  DROP COLUMN "claimReminderAt",
  DROP COLUMN "collectorMode",
  DROP COLUMN "exclusiveReleasedAt",
  DROP COLUMN "invitationRound",
  DROP COLUMN "openedToAllAt",
  DROP COLUMN "openedToAllReason",
  DROP COLUMN "preferredCharitySiteIds",
  DROP COLUMN "preferredStatus",
  DROP COLUMN "unclaimedHostAlertAt";
ALTER TABLE "consolidated_schedules" DROP COLUMN "collectorMode", DROP COLUMN "preferredCharitySiteIds";
ALTER TABLE "consolidated_groups" DROP COLUMN "preferredCharitySiteIds";
ALTER TABLE "sites" DROP COLUMN "acceptsChilledFood";
DROP TYPE "ConsolidatedInvitationClosedReason";
DROP TYPE "ConsolidatedInvitationStatus";
DROP TYPE "ConsolidatedOpenToAllReason";
DROP TYPE "ConsolidatedPreferredStatus";
DROP TYPE "ConsolidatedCollectorMode";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261212000000_consolidated_preferred_charities';
COMMIT;
```

Exclusive master listings published to an accepted charity (X1) are ordinary `food_listings` rows
using the existing `exclusiveToOrgId` / `releasedAt` columns. After a schema rollback, any that are
still unreleased stay reserved until they expire. To open them immediately:

```sql
UPDATE food_listings SET "releasedAt" = NOW(), "releasedReason" = 'BUSINESS_RELEASED'
WHERE "consolidatedRole" = 'MASTER' AND "exclusiveToOrgId" IS NOT NULL AND "releasedAt" IS NULL
  AND status IN ('ACTIVE', 'PARTIAL');
```

## 4. After deploy
- The sweep log line gains the steps `preferredEligibility`, `preferredReminder`, `preferredFallback`,
  `exclusiveClaimReminder` and `exclusiveUnclaimedAlert` (logged only when non-zero).
- Constants (X7, X2) live in `src/modules/consolidated/consolidated.constants.ts`:
  `PREFERRED_REMINDER_HOURS = 24`, `PREFERRED_LATE_SAVE_MINUTES = 60`,
  `PREFERRED_CLAIM_REMINDER_MINUTES = 30`.
