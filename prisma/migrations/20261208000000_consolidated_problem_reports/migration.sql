-- Consolidated collections: a charity can report a problem with a pickup.
-- CreateEnum
CREATE TYPE "ConsolidatedProblemReason" AS ENUM ('FOOD_NOT_SUITABLE', 'FOOD_NOT_THERE', 'NO_ACCESS', 'OTHER');

-- CreateEnum
CREATE TYPE "ConsolidatedProblemStatus" AS ENUM ('OPEN', 'RESOLVED');

-- CreateTable
CREATE TABLE "consolidated_problem_reports" (
    "id" SERIAL NOT NULL,
    "collectionId" INTEGER NOT NULL,
    "claimId" INTEGER NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "reportedByUserId" INTEGER NOT NULL,
    "reason" "ConsolidatedProblemReason" NOT NULL,
    "details" TEXT,
    "photoUrls" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "supportHandles" BOOLEAN NOT NULL DEFAULT true,
    "status" "ConsolidatedProblemStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "consolidated_problem_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "consolidated_problem_reports_collectionId_status_idx" ON "consolidated_problem_reports"("collectionId", "status");

-- CreateIndex
CREATE INDEX "consolidated_problem_reports_status_createdAt_idx" ON "consolidated_problem_reports"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "consolidated_problem_reports" ADD CONSTRAINT "consolidated_problem_reports_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "consolidated_collections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
