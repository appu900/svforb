-- S7: Savers orders, lines, events, reservations, collection codes and authorisations. Additive only.
-- CreateEnum
CREATE TYPE "SaversOrderStatus" AS ENUM ('PENDING_PAYMENT', 'PAYMENT_FAILED', 'PAID', 'AWAITING_COLLECTION', 'COLLECTED', 'NO_SHOW', 'CANCELLED_BY_CONSUMER', 'CANCELLED_BY_BUSINESS', 'CANCELLED_BY_ADMIN');

-- CreateEnum
CREATE TYPE "FulfilmentType" AS ENUM ('SELF_COLLECT', 'NOMINATED_COLLECTOR', 'GIFT', 'DELIVERY');

-- CreateEnum
CREATE TYPE "OrderRefundState" AS ENUM ('NONE', 'PARTIAL', 'FULL');

-- CreateEnum
CREATE TYPE "OrderIssueState" AS ENUM ('NONE', 'OPEN', 'RESOLVED');

-- CreateEnum
CREATE TYPE "OrderPayoutState" AS ENUM ('NOT_DUE', 'PENDING', 'PROCESSING', 'PAID', 'FAILED', 'ADJUSTED');

-- CreateEnum
CREATE TYPE "ReceiptAckState" AS ENUM ('NOT_REQUIRED', 'PENDING', 'ACKNOWLEDGED');

-- CreateEnum
CREATE TYPE "GiftState" AS ENUM ('UNCLAIMED', 'ACCEPTED', 'COLLECTED', 'DECLINED', 'EXPIRED', 'CANCELLED', 'REASSIGNED');

-- CreateEnum
CREATE TYPE "RedemptionMethod" AS ENUM ('CONSUMER_SWIPE', 'RETAILER_CODE');

-- CreateEnum
CREATE TYPE "OrderActorType" AS ENUM ('CONSUMER', 'BUSINESS_USER', 'ADMIN', 'SYSTEM', 'PROVIDER');

-- CreateEnum
CREATE TYPE "StockReservationStatus" AS ENUM ('HELD', 'CONVERTED', 'RELEASED');

-- CreateEnum
CREATE TYPE "CollectionCodeStatus" AS ENUM ('ACTIVE', 'USED', 'VOID');

-- CreateEnum
CREATE TYPE "CollectionHolderType" AS ENUM ('PURCHASER', 'NOMINEE', 'GIFT_RECIPIENT');

-- CreateEnum
CREATE TYPE "CollectionAuthorisationStatus" AS ENUM ('ACTIVE', 'REVOKED', 'USED', 'VOID');

-- CreateTable
CREATE TABLE "savers_orders" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "module" "ModuleKey" NOT NULL DEFAULT 'SAVERS',
    "organisationId" INTEGER NOT NULL,
    "siteId" INTEGER NOT NULL,
    "purchaserId" INTEGER NOT NULL,
    "status" "SaversOrderStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "fulfilmentType" "FulfilmentType" NOT NULL,
    "refundState" "OrderRefundState" NOT NULL DEFAULT 'NONE',
    "issueState" "OrderIssueState" NOT NULL DEFAULT 'NONE',
    "payoutState" "OrderPayoutState" NOT NULL DEFAULT 'NOT_DUE',
    "receiptAckState" "ReceiptAckState" NOT NULL DEFAULT 'NOT_REQUIRED',
    "giftState" "GiftState",
    "currency" TEXT NOT NULL,
    "grossMinor" INTEGER NOT NULL,
    "taxMinor" INTEGER NOT NULL,
    "savingMinor" INTEGER NOT NULL,
    "feeMinor" INTEGER,
    "businessShareMinor" INTEGER,
    "savefulShareMinor" INTEGER,
    "donationMinor" INTEGER,
    "refundedMinor" INTEGER NOT NULL DEFAULT 0,
    "commissionBps" INTEGER NOT NULL,
    "donationEnabled" BOOLEAN NOT NULL,
    "donationShareBps" INTEGER NOT NULL,
    "donationRecipientName" TEXT,
    "cancellationCutoffMinutes" INTEGER NOT NULL,
    "noShowGraceMinutes" INTEGER NOT NULL,
    "taxRateBps" INTEGER NOT NULL,
    "gstRegistered" BOOLEAN NOT NULL,
    "termsVersion" TEXT NOT NULL,
    "snapshotGroupId" INTEGER,
    "snapshotClusterId" INTEGER,
    "snapshotTerritoryId" INTEGER,
    "collectionStart" TIMESTAMPTZ(3) NOT NULL,
    "collectionEnd" TIMESTAMPTZ(3) NOT NULL,
    "lateUntil" TIMESTAMPTZ(3),
    "paymentIntentId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "idempotencyBodyHash" TEXT NOT NULL,
    "reservationExpiresAt" TIMESTAMPTZ(3) NOT NULL,
    "collectedAt" TIMESTAMPTZ(3),
    "redemptionMethod" "RedemptionMethod",
    "redeemedByType" "OrderActorType",
    "redeemedByRef" TEXT,
    "noShowAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),
    "cancelReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "savers_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "savers_order_lines" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "orderId" INTEGER NOT NULL,
    "listingId" INTEGER NOT NULL,
    "productId" INTEGER,
    "name" TEXT NOT NULL,
    "kind" "ProductKind" NOT NULL,
    "foodType" "FoodType" NOT NULL,
    "categoryKey" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPriceMinor" INTEGER NOT NULL,
    "referencePriceMinor" INTEGER NOT NULL,
    "netWeightKg" DECIMAL(10,3),
    "batchNumber" TEXT,
    "foodDateType" "FoodDateType" NOT NULL,
    "foodDate" DATE,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "savers_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_events" (
    "id" SERIAL NOT NULL,
    "orderId" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "actorType" "OrderActorType" NOT NULL,
    "actorRef" TEXT,
    "data" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_reservations" (
    "id" SERIAL NOT NULL,
    "listingId" INTEGER NOT NULL,
    "orderId" INTEGER NOT NULL,
    "units" INTEGER NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "status" "StockReservationStatus" NOT NULL DEFAULT 'HELD',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "stock_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_codes" (
    "id" SERIAL NOT NULL,
    "orderId" INTEGER NOT NULL,
    "siteId" INTEGER NOT NULL,
    "codeHash" TEXT NOT NULL,
    "codeCipher" TEXT NOT NULL,
    "status" "CollectionCodeStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "collection_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_authorisations" (
    "id" SERIAL NOT NULL,
    "orderId" INTEGER NOT NULL,
    "holderType" "CollectionHolderType" NOT NULL,
    "consumerId" INTEGER,
    "status" "CollectionAuthorisationStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "collection_authorisations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "savers_orders_publicId_key" ON "savers_orders"("publicId");

-- CreateIndex
CREATE UNIQUE INDEX "savers_orders_reference_key" ON "savers_orders"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "savers_orders_paymentIntentId_key" ON "savers_orders"("paymentIntentId");

-- CreateIndex
CREATE INDEX "savers_orders_siteId_status_collectionStart_idx" ON "savers_orders"("siteId", "status", "collectionStart");

-- CreateIndex
CREATE INDEX "savers_orders_organisationId_status_createdAt_idx" ON "savers_orders"("organisationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "savers_orders_purchaserId_createdAt_idx" ON "savers_orders"("purchaserId", "createdAt");

-- CreateIndex
CREATE INDEX "savers_orders_status_reservationExpiresAt_idx" ON "savers_orders"("status", "reservationExpiresAt");

-- CreateIndex
CREATE INDEX "savers_orders_snapshotGroupId_idx" ON "savers_orders"("snapshotGroupId");

-- CreateIndex
CREATE INDEX "savers_orders_snapshotClusterId_idx" ON "savers_orders"("snapshotClusterId");

-- CreateIndex
CREATE INDEX "savers_orders_snapshotTerritoryId_idx" ON "savers_orders"("snapshotTerritoryId");

-- CreateIndex
CREATE UNIQUE INDEX "savers_orders_purchaserId_idempotencyKey_key" ON "savers_orders"("purchaserId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "savers_order_lines_publicId_key" ON "savers_order_lines"("publicId");

-- CreateIndex
CREATE INDEX "savers_order_lines_orderId_idx" ON "savers_order_lines"("orderId");

-- CreateIndex
CREATE INDEX "savers_order_lines_listingId_idx" ON "savers_order_lines"("listingId");

-- CreateIndex
CREATE INDEX "order_events_orderId_createdAt_idx" ON "order_events"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "stock_reservations_status_expiresAt_idx" ON "stock_reservations"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "stock_reservations_orderId_idx" ON "stock_reservations"("orderId");

-- CreateIndex
CREATE INDEX "stock_reservations_listingId_status_idx" ON "stock_reservations"("listingId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "collection_codes_orderId_key" ON "collection_codes"("orderId");

-- CreateIndex
CREATE INDEX "collection_codes_siteId_codeHash_status_idx" ON "collection_codes"("siteId", "codeHash", "status");

-- CreateIndex
CREATE INDEX "collection_authorisations_orderId_status_idx" ON "collection_authorisations"("orderId", "status");

-- CreateIndex
CREATE INDEX "collection_authorisations_consumerId_status_idx" ON "collection_authorisations"("consumerId", "status");

-- AddForeignKey
ALTER TABLE "savers_orders" ADD CONSTRAINT "savers_orders_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "savers_orders" ADD CONSTRAINT "savers_orders_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "savers_orders" ADD CONSTRAINT "savers_orders_purchaserId_fkey" FOREIGN KEY ("purchaserId") REFERENCES "consumers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "savers_order_lines" ADD CONSTRAINT "savers_order_lines_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "savers_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "savers_order_lines" ADD CONSTRAINT "savers_order_lines_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "savers_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "savers_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "savers_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "savers_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_codes" ADD CONSTRAINT "collection_codes_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "savers_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_authorisations" ADD CONSTRAINT "collection_authorisations_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "savers_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_authorisations" ADD CONSTRAINT "collection_authorisations_consumerId_fkey" FOREIGN KEY ("consumerId") REFERENCES "consumers"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- CHECKs Prisma cannot express (R-INV-02, R-ORD-06).
ALTER TABLE "savers_order_lines" ADD CONSTRAINT "savers_order_lines_amounts_check" CHECK (
  "quantity" >= 1 AND "unitPriceMinor" > 0 AND "unitPriceMinor" < "referencePriceMinor"
);
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_units_check" CHECK ("units" >= 1);
ALTER TABLE "savers_orders" ADD CONSTRAINT "savers_orders_amounts_check" CHECK (
  "grossMinor" > 0 AND "taxMinor" >= 0 AND "taxMinor" <= "grossMinor" AND "refundedMinor" >= 0
  AND "refundedMinor" <= "grossMinor" AND "collectionEnd" > "collectionStart"
);
