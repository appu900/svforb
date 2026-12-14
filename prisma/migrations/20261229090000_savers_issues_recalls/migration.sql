-- S11c (R-ORD-33..36): support issues, recalls, consumer flag review columns. Additive only: new enums and tables,
-- two nullable columns on consumer_flags, indexes on the new Savers tables. Rollback SQL in DEPLOYMENT.md.

-- CreateEnum
CREATE TYPE "SupportIssueReason" AS ENUM ('NOT_AS_DESCRIBED', 'MISSING_ITEMS', 'QUALITY_OR_SAFETY', 'SHOP_CLOSED_OR_NOT_FOUND', 'OTHER');

-- CreateEnum
CREATE TYPE "SupportIssueStatus" AS ENUM ('OPEN', 'AWAITING_BUSINESS', 'AWAITING_ADMIN', 'RESOLVED');

-- AlterTable
ALTER TABLE "consumer_flags" ADD COLUMN     "reviewedAt" TIMESTAMPTZ(3),
ADD COLUMN     "reviewedByUserId" INTEGER;

-- CreateTable
CREATE TABLE "support_issues" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "orderId" INTEGER NOT NULL,
    "consumerId" INTEGER NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "siteId" INTEGER NOT NULL,
    "reason" "SupportIssueReason" NOT NULL,
    "details" TEXT NOT NULL,
    "photoKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "SupportIssueStatus" NOT NULL DEFAULT 'OPEN',
    "proposedRefundMinor" INTEGER,
    "proposedAt" TIMESTAMPTZ(3),
    "businessReply" TEXT,
    "businessRepliedAt" TIMESTAMPTZ(3),
    "businessReplyUserId" INTEGER,
    "businessAcceptedAt" TIMESTAMPTZ(3),
    "businessAcceptedUserId" INTEGER,
    "resolution" TEXT,
    "refundMinor" INTEGER,
    "resolvedByUserId" INTEGER,
    "resolvedAt" TIMESTAMPTZ(3),
    "businessCaused" BOOLEAN,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "support_issues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "savers_recalls" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "batchNumber" TEXT NOT NULL,
    "productId" INTEGER,
    "reason" TEXT NOT NULL,
    "instructions" TEXT NOT NULL,
    "initiatedBy" TEXT NOT NULL,
    "createdByUserId" INTEGER NOT NULL,
    "siteIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "removedListingCount" INTEGER NOT NULL DEFAULT 0,
    "affectedOrderCount" INTEGER NOT NULL DEFAULT 0,
    "cancelledOrderCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "savers_recalls_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "support_issues_publicId_key" ON "support_issues"("publicId");

-- CreateIndex
CREATE INDEX "support_issues_orderId_idx" ON "support_issues"("orderId");

-- CreateIndex
CREATE INDEX "support_issues_organisationId_status_createdAt_idx" ON "support_issues"("organisationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "support_issues_siteId_status_createdAt_idx" ON "support_issues"("siteId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "support_issues_status_createdAt_idx" ON "support_issues"("status", "createdAt");

-- CreateIndex
CREATE INDEX "support_issues_consumerId_createdAt_idx" ON "support_issues"("consumerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "support_issues_open_order_key" ON "support_issues"("orderId") WHERE (status <> 'RESOLVED'::"SupportIssueStatus");

-- CreateIndex
CREATE UNIQUE INDEX "savers_recalls_publicId_key" ON "savers_recalls"("publicId");

-- CreateIndex
CREATE INDEX "savers_recalls_organisationId_createdAt_idx" ON "savers_recalls"("organisationId", "createdAt");

-- CreateIndex
CREATE INDEX "savers_listings_organisationId_batchNumber_idx" ON "savers_listings"("organisationId", "batchNumber");

-- CreateIndex
CREATE INDEX "savers_order_lines_batchNumber_idx" ON "savers_order_lines"("batchNumber");

-- AddForeignKey
ALTER TABLE "support_issues" ADD CONSTRAINT "support_issues_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "savers_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_issues" ADD CONSTRAINT "support_issues_consumerId_fkey" FOREIGN KEY ("consumerId") REFERENCES "consumers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

