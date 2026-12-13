-- CreateEnum
CREATE TYPE "RefundReason" AS ENUM ('CONSUMER_CANCEL', 'BUSINESS_CANCEL', 'STORE_CLOSED', 'ISSUE_RESOLUTION', 'ADMIN', 'RECALL');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED');

-- CreateEnum
CREATE TYPE "BusinessChargeStatus" AS ENUM ('OPEN', 'NETTED', 'CHARGED', 'WAIVED');

-- CreateTable
CREATE TABLE "refunds" (
    "id" SERIAL NOT NULL,
    "orderId" INTEGER NOT NULL,
    "providerRefundId" TEXT,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "reason" "RefundReason" NOT NULL,
    "businessCaused" BOOLEAN NOT NULL,
    "status" "RefundStatus" NOT NULL DEFAULT 'PENDING',
    "failureReason" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "createdByType" "OrderActorType" NOT NULL,
    "createdByRef" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_charges" (
    "id" SERIAL NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "orderId" INTEGER,
    "refundId" INTEGER,
    "reason" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "status" "BusinessChargeStatus" NOT NULL DEFAULT 'OPEN',
    "settledByPayoutId" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "business_charges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "refunds_providerRefundId_key" ON "refunds"("providerRefundId");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_idempotencyKey_key" ON "refunds"("idempotencyKey");

-- CreateIndex
CREATE INDEX "refunds_orderId_createdAt_idx" ON "refunds"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "refunds_status_updatedAt_idx" ON "refunds"("status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "business_charges_refundId_key" ON "business_charges"("refundId");

-- CreateIndex
CREATE INDEX "business_charges_organisationId_status_createdAt_idx" ON "business_charges"("organisationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "business_charges_orderId_idx" ON "business_charges"("orderId");

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "savers_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_charges" ADD CONSTRAINT "business_charges_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "savers_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_charges" ADD CONSTRAINT "business_charges_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- CHECKs Prisma cannot express.
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_amount_check" CHECK ("amountMinor" > 0);
ALTER TABLE "business_charges" ADD CONSTRAINT "business_charges_amount_check" CHECK ("amountMinor" >= 0);
