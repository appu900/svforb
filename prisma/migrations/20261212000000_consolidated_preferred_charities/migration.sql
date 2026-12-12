-- Consolidated Collections: Preferred charities (docs/preferred-charities/SPEC.md §5).
-- Additive only: new enums, new nullable / defaulted columns, one new table.
-- Existing collections and schedules become ANY_NEARBY with a null preferredStatus,
-- so behaviour is unchanged until a host chooses preferred charities.
-- Rollback SQL: docs/preferred-charities/DEPLOYMENT.md.
-- CreateEnum
CREATE TYPE "ConsolidatedCollectorMode" AS ENUM ('ANY_NEARBY', 'PREFERRED_FIRST');

-- CreateEnum
CREATE TYPE "ConsolidatedPreferredStatus" AS ENUM ('WAITING', 'ACCEPTED', 'OPENED_TO_ALL');

-- CreateEnum
CREATE TYPE "ConsolidatedOpenToAllReason" AS ENUM ('LIST_BY_TIME', 'ALL_DECLINED', 'HOST_OFFERED', 'CHARITY_WITHDREW', 'NONE_ELIGIBLE');

-- CreateEnum
CREATE TYPE "ConsolidatedInvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'CLOSED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "ConsolidatedInvitationClosedReason" AS ENUM ('ANOTHER_ACCEPTED', 'OPENED_TO_ALL', 'REISSUED', 'REMOVED', 'SWITCHED_TO_ANY', 'INELIGIBLE', 'CANCELLED');

-- AlterTable
ALTER TABLE "sites" ADD COLUMN     "acceptsChilledFood" BOOLEAN;

-- AlterTable
ALTER TABLE "consolidated_groups" ADD COLUMN     "preferredCharitySiteIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[];

-- AlterTable
ALTER TABLE "consolidated_schedules" ADD COLUMN     "collectorMode" "ConsolidatedCollectorMode" NOT NULL DEFAULT 'ANY_NEARBY',
ADD COLUMN     "preferredCharitySiteIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[];

-- AlterTable
ALTER TABLE "consolidated_collections" ADD COLUMN     "acceptedInvitationId" INTEGER,
ADD COLUMN     "claimReminderAt" TIMESTAMP(3),
ADD COLUMN     "collectorMode" "ConsolidatedCollectorMode" NOT NULL DEFAULT 'ANY_NEARBY',
ADD COLUMN     "exclusiveReleasedAt" TIMESTAMP(3),
ADD COLUMN     "invitationRound" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "openedToAllAt" TIMESTAMP(3),
ADD COLUMN     "openedToAllReason" "ConsolidatedOpenToAllReason",
ADD COLUMN     "preferredCharitySiteIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
ADD COLUMN     "preferredStatus" "ConsolidatedPreferredStatus",
ADD COLUMN     "unclaimedHostAlertAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "consolidated_charity_invitations" (
    "id" SERIAL NOT NULL,
    "collectionId" INTEGER NOT NULL,
    "round" INTEGER NOT NULL,
    "charityOrgId" INTEGER NOT NULL,
    "charitySiteId" INTEGER NOT NULL,
    "rank" INTEGER NOT NULL,
    "status" "ConsolidatedInvitationStatus" NOT NULL DEFAULT 'PENDING',
    "closedReason" "ConsolidatedInvitationClosedReason",
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "reminderSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "consolidated_charity_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "consolidated_charity_invitations_charityOrgId_status_idx" ON "consolidated_charity_invitations"("charityOrgId", "status");

-- CreateIndex
CREATE INDEX "consolidated_charity_invitations_collectionId_status_idx" ON "consolidated_charity_invitations"("collectionId", "status");

-- CreateIndex
CREATE INDEX "consolidated_charity_invitations_charitySiteId_idx" ON "consolidated_charity_invitations"("charitySiteId");

-- CreateIndex
CREATE UNIQUE INDEX "consolidated_charity_invitations_round_site_key" ON "consolidated_charity_invitations"("collectionId", "round", "charitySiteId");

-- CreateIndex
CREATE UNIQUE INDEX "consolidated_charity_invitations_round_org_key" ON "consolidated_charity_invitations"("collectionId", "round", "charityOrgId");

-- CreateIndex
CREATE UNIQUE INDEX "consolidated_collections_acceptedInvitationId_key" ON "consolidated_collections"("acceptedInvitationId");

-- CreateIndex
CREATE INDEX "consolidated_collections_preferredStatus_idx" ON "consolidated_collections"("preferredStatus");

-- AddForeignKey
ALTER TABLE "consolidated_collections" ADD CONSTRAINT "consolidated_collections_acceptedInvitationId_fkey" FOREIGN KEY ("acceptedInvitationId") REFERENCES "consolidated_charity_invitations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consolidated_charity_invitations" ADD CONSTRAINT "consolidated_charity_invitations_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "consolidated_collections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consolidated_charity_invitations" ADD CONSTRAINT "consolidated_charity_invitations_charityOrgId_fkey" FOREIGN KEY ("charityOrgId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consolidated_charity_invitations" ADD CONSTRAINT "consolidated_charity_invitations_charitySiteId_fkey" FOREIGN KEY ("charitySiteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

