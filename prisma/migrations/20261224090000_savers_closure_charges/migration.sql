
-- CreateEnum
CREATE TYPE "BusinessChargeRecoveryMethod" AS ENUM ('NETTED', 'CHARGED');

-- CreateEnum
CREATE TYPE "BusinessChargeCollectionStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED');

-- CreateEnum
CREATE TYPE "StoreClosureReason" AS ENUM ('CLOSING_EARLY', 'RAN_OUT', 'EMERGENCY', 'OTHER');

-- CreateEnum
CREATE TYPE "AdminTaskType" AS ENUM ('BUSINESS_CHARGE_FAILED');

-- CreateEnum
CREATE TYPE "AdminTaskStatus" AS ENUM ('OPEN', 'DONE');

-- AlterEnum
ALTER TYPE "RefundReason" ADD VALUE 'STOCK_GONE';

-- AlterTable
ALTER TABLE "business_charges" ADD COLUMN     "collectionId" INTEGER,
ADD COLUMN     "recoveredMinor" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "payouts" ADD COLUMN     "nettedMinor" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "business_charge_recoveries" (
    "id" SERIAL NOT NULL,
    "chargeId" INTEGER NOT NULL,
    "method" "BusinessChargeRecoveryMethod" NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "payoutId" INTEGER,
    "collectionId" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "business_charge_recoveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_charge_collections" (
    "id" SERIAL NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "status" "BusinessChargeCollectionStatus" NOT NULL DEFAULT 'PENDING',
    "providerPaymentId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "failureReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "business_charge_collections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site_closures" (
    "id" SERIAL NOT NULL,
    "siteId" INTEGER NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "localDate" DATE NOT NULL,
    "reason" "StoreClosureReason" NOT NULL,
    "note" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "closedByUserId" INTEGER NOT NULL,
    "refundedOrders" INTEGER NOT NULL,
    "pausedListings" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "site_closures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_tasks" (
    "id" SERIAL NOT NULL,
    "type" "AdminTaskType" NOT NULL,
    "status" "AdminTaskStatus" NOT NULL DEFAULT 'OPEN',
    "ref" TEXT NOT NULL,
    "organisationId" INTEGER,
    "orderId" INTEGER,
    "details" JSONB NOT NULL,
    "resolvedAt" TIMESTAMPTZ(3),
    "resolvedByUserId" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "admin_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "business_charge_recoveries_chargeId_idx" ON "business_charge_recoveries"("chargeId");

-- CreateIndex
CREATE INDEX "business_charge_recoveries_payoutId_idx" ON "business_charge_recoveries"("payoutId");

-- CreateIndex
CREATE INDEX "business_charge_recoveries_collectionId_idx" ON "business_charge_recoveries"("collectionId");

-- CreateIndex
CREATE UNIQUE INDEX "business_charge_collections_providerPaymentId_key" ON "business_charge_collections"("providerPaymentId");

-- CreateIndex
CREATE UNIQUE INDEX "business_charge_collections_idempotencyKey_key" ON "business_charge_collections"("idempotencyKey");

-- CreateIndex
CREATE INDEX "business_charge_collections_organisationId_createdAt_idx" ON "business_charge_collections"("organisationId", "createdAt");

-- CreateIndex
CREATE INDEX "business_charge_collections_status_updatedAt_idx" ON "business_charge_collections"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "site_closures_organisationId_createdAt_idx" ON "site_closures"("organisationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "site_closures_siteId_localDate_key" ON "site_closures"("siteId", "localDate");

-- CreateIndex
CREATE INDEX "admin_tasks_status_createdAt_idx" ON "admin_tasks"("status", "createdAt");

-- CreateIndex
CREATE INDEX "admin_tasks_organisationId_createdAt_idx" ON "admin_tasks"("organisationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "admin_tasks_open_key" ON "admin_tasks"("type", "ref") WHERE (status = 'OPEN'::"AdminTaskStatus");

-- CreateIndex
CREATE INDEX "business_charges_collectionId_idx" ON "business_charges"("collectionId");

-- CreateIndex
CREATE INDEX "business_charges_status_createdAt_idx" ON "business_charges"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "business_charges" ADD CONSTRAINT "business_charges_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "business_charge_collections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_charge_recoveries" ADD CONSTRAINT "business_charge_recoveries_chargeId_fkey" FOREIGN KEY ("chargeId") REFERENCES "business_charges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_charge_recoveries" ADD CONSTRAINT "business_charge_recoveries_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "payouts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_charge_recoveries" ADD CONSTRAINT "business_charge_recoveries_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "business_charge_collections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- S9b: money is never negative; a charge is never over-recovered.
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_netted_check" CHECK ("nettedMinor" >= 0);
ALTER TABLE "business_charges" ADD CONSTRAINT "business_charges_recovered_check" CHECK ("recoveredMinor" >= 0 AND "recoveredMinor" <= "amountMinor");
ALTER TABLE "business_charge_recoveries" ADD CONSTRAINT "business_charge_recoveries_amount_check" CHECK ("amountMinor" > 0);
ALTER TABLE "business_charge_collections" ADD CONSTRAINT "business_charge_collections_amount_check" CHECK ("amountMinor" > 0);
ALTER TABLE "site_closures" ADD CONSTRAINT "site_closures_counts_check" CHECK ("refundedOrders" >= 0 AND "pausedListings" >= 0);
