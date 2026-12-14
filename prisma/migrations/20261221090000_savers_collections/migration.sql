-- CreateEnum
CREATE TYPE "OutcomePathway" AS ENUM ('SOLD_TO_CONSUMER', 'SOLD_TO_BUSINESS', 'DONATED', 'NO_SHOW', 'WITHDRAWN_TO_RETAIL', 'DISCARDED', 'OTHER_UNCONFIRMED');

-- CreateEnum
CREATE TYPE "WeightBasis" AS ENUM ('MEASURED', 'ESTIMATED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "PayoutKind" AS ENUM ('PAYOUT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('PENDING', 'PROCESSING', 'PAID', 'FAILED');

-- CreateEnum
CREATE TYPE "ConsumerFlagReason" AS ENUM ('NO_SHOWS', 'ISSUES');

-- CreateEnum
CREATE TYPE "ConsumerFlagStatus" AS ENUM ('OPEN', 'REVIEWED');

-- AlterTable
ALTER TABLE "savers_orders" ADD COLUMN     "redemptionIdempotencyKey" TEXT;

-- CreateTable
CREATE TABLE "food_outcomes" (
    "id" SERIAL NOT NULL,
    "module" "ModuleKey" NOT NULL,
    "pathway" "OutcomePathway" NOT NULL,
    "siteId" INTEGER NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "rootListingId" INTEGER,
    "units" INTEGER NOT NULL,
    "weightKg" DECIMAL(10,3),
    "weightBasis" "WeightBasis" NOT NULL,
    "valueMinor" INTEGER,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "food_outcomes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payouts" (
    "id" SERIAL NOT NULL,
    "orderId" INTEGER NOT NULL,
    "kind" "PayoutKind" NOT NULL,
    "payoutAccountId" INTEGER NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "providerTransferId" TEXT,
    "providerPayoutId" TEXT,
    "status" "PayoutStatus" NOT NULL DEFAULT 'PENDING',
    "failureCode" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" SERIAL NOT NULL,
    "orderId" INTEGER,
    "organisationId" INTEGER,
    "type" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "providerRef" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consumer_flags" (
    "id" SERIAL NOT NULL,
    "consumerId" INTEGER NOT NULL,
    "reason" "ConsumerFlagReason" NOT NULL,
    "count" INTEGER NOT NULL,
    "status" "ConsumerFlagStatus" NOT NULL DEFAULT 'OPEN',
    "note" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "consumer_flags_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "food_outcomes_organisationId_occurredAt_idx" ON "food_outcomes"("organisationId", "occurredAt");

-- CreateIndex
CREATE INDEX "food_outcomes_siteId_occurredAt_idx" ON "food_outcomes"("siteId", "occurredAt");

-- CreateIndex
CREATE INDEX "food_outcomes_rootListingId_idx" ON "food_outcomes"("rootListingId");

-- CreateIndex
CREATE UNIQUE INDEX "food_outcomes_sourceType_sourceId_pathway_key" ON "food_outcomes"("sourceType", "sourceId", "pathway");

-- CreateIndex
CREATE UNIQUE INDEX "payouts_providerTransferId_key" ON "payouts"("providerTransferId");

-- CreateIndex
CREATE UNIQUE INDEX "payouts_idempotencyKey_key" ON "payouts"("idempotencyKey");

-- CreateIndex
CREATE INDEX "payouts_orderId_kind_idx" ON "payouts"("orderId", "kind");

-- CreateIndex
CREATE INDEX "payouts_status_updatedAt_idx" ON "payouts"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "payouts_payoutAccountId_status_idx" ON "payouts"("payoutAccountId", "status");

-- CreateIndex
CREATE INDEX "payouts_providerPayoutId_idx" ON "payouts"("providerPayoutId");

-- CreateIndex
CREATE UNIQUE INDEX "payouts_order_payout_key" ON "payouts"("orderId") WHERE (kind = 'PAYOUT'::"PayoutKind");

-- CreateIndex
CREATE INDEX "ledger_entries_orderId_createdAt_idx" ON "ledger_entries"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "ledger_entries_organisationId_createdAt_idx" ON "ledger_entries"("organisationId", "createdAt");

-- CreateIndex
CREATE INDEX "ledger_entries_providerRef_idx" ON "ledger_entries"("providerRef");

-- CreateIndex
CREATE INDEX "consumer_flags_consumerId_reason_status_idx" ON "consumer_flags"("consumerId", "reason", "status");

-- CreateIndex
CREATE INDEX "consumer_flags_status_createdAt_idx" ON "consumer_flags"("status", "createdAt");

-- CreateIndex
CREATE INDEX "savers_orders_siteId_collectedAt_idx" ON "savers_orders"("siteId", "collectedAt");

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "savers_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_payoutAccountId_fkey" FOREIGN KEY ("payoutAccountId") REFERENCES "payout_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consumer_flags" ADD CONSTRAINT "consumer_flags_consumerId_fkey" FOREIGN KEY ("consumerId") REFERENCES "consumers"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- CHECKs Prisma cannot express.
ALTER TABLE "food_outcomes" ADD CONSTRAINT "food_outcomes_units_check" CHECK ("units" >= 1 AND ("weightKg" IS NULL OR "weightKg" >= 0));
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_amount_check" CHECK ("amountMinor" >= 0 AND "attempts" >= 0);
ALTER TABLE "consumer_flags" ADD CONSTRAINT "consumer_flags_count_check" CHECK ("count" >= 1);
