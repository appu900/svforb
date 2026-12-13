-- CreateEnum
CREATE TYPE "DisputeStatus" AS ENUM ('OPEN', 'WON', 'LOST');

-- CreateEnum
CREATE TYPE "ReconciliationStatus" AS ENUM ('OK', 'MISMATCH', 'FAILED');

-- AlterEnum
ALTER TYPE "AdminTaskType" ADD VALUE 'DISPUTE_OPENED';

-- CreateTable
CREATE TABLE "disputes" (
    "id" SERIAL NOT NULL,
    "orderId" INTEGER NOT NULL,
    "providerDisputeId" TEXT NOT NULL,
    "providerChargeId" TEXT,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "DisputeStatus" NOT NULL DEFAULT 'OPEN',
    "providerStatus" TEXT NOT NULL,
    "openedAt" TIMESTAMPTZ(3) NOT NULL,
    "closedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "disputes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_runs" (
    "id" SERIAL NOT NULL,
    "day" DATE NOT NULL,
    "status" "ReconciliationStatus" NOT NULL,
    "checked" INTEGER NOT NULL,
    "mismatches" INTEGER NOT NULL,
    "details" JSONB NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "finishedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "reconciliation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "disputes_providerDisputeId_key" ON "disputes"("providerDisputeId");

-- CreateIndex
CREATE INDEX "disputes_orderId_status_idx" ON "disputes"("orderId", "status");

-- CreateIndex
CREATE INDEX "disputes_status_createdAt_idx" ON "disputes"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "reconciliation_runs_day_key" ON "reconciliation_runs"("day");

-- CreateIndex
CREATE INDEX "reconciliation_runs_status_day_idx" ON "reconciliation_runs"("status", "day");

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "savers_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- S9c: amounts and counts are never negative.
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_amount_check" CHECK ("amountMinor" >= 0);
ALTER TABLE "reconciliation_runs" ADD CONSTRAINT "reconciliation_runs_counts_check" CHECK ("checked" >= 0 AND "mismatches" >= 0);
