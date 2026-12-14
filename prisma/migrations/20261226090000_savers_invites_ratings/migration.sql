-- S10a: collection invites (nominees, gifts; R-GFT-01..08) and item ratings (R-PST-02, written from S10b).
-- Additive only. Rollback SQL: DEPLOYMENT.md.

-- CreateEnum
CREATE TYPE "CollectionInviteKind" AS ENUM ('NOMINEE', 'GIFT');

-- CreateEnum
CREATE TYPE "CollectionInviteStatus" AS ENUM ('READY', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'REVOKED');

-- CreateTable
CREATE TABLE "collection_invites" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "orderId" INTEGER NOT NULL,
    "kind" "CollectionInviteKind" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "recipientName" TEXT,
    "message" TEXT,
    "status" "CollectionInviteStatus" NOT NULL DEFAULT 'READY',
    "acceptedByConsumerId" INTEGER,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "acceptedAt" TIMESTAMPTZ(3),
    "declinedAt" TIMESTAMPTZ(3),
    "revokedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "collection_invites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "item_ratings" (
    "id" SERIAL NOT NULL,
    "orderLineId" INTEGER NOT NULL,
    "consumerId" INTEGER NOT NULL,
    "score" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "item_ratings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "collection_invites_publicId_key" ON "collection_invites"("publicId");

-- CreateIndex
CREATE UNIQUE INDEX "collection_invites_tokenHash_key" ON "collection_invites"("tokenHash");

-- CreateIndex
CREATE INDEX "collection_invites_orderId_status_idx" ON "collection_invites"("orderId", "status");

-- CreateIndex
CREATE INDEX "collection_invites_status_expiresAt_idx" ON "collection_invites"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "collection_invites_acceptedByConsumerId_status_idx" ON "collection_invites"("acceptedByConsumerId", "status");

-- CreateIndex
CREATE INDEX "item_ratings_consumerId_idx" ON "item_ratings"("consumerId");

-- CreateIndex
CREATE UNIQUE INDEX "item_ratings_orderLineId_consumerId_key" ON "item_ratings"("orderLineId", "consumerId");

-- CreateIndex
CREATE INDEX "savers_orders_fulfilmentType_status_collectionStart_idx" ON "savers_orders"("fulfilmentType", "status", "collectionStart");

-- AddForeignKey
ALTER TABLE "collection_invites" ADD CONSTRAINT "collection_invites_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "savers_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_invites" ADD CONSTRAINT "collection_invites_acceptedByConsumerId_fkey" FOREIGN KEY ("acceptedByConsumerId") REFERENCES "consumers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_ratings" ADD CONSTRAINT "item_ratings_orderLineId_fkey" FOREIGN KEY ("orderLineId") REFERENCES "savers_order_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_ratings" ADD CONSTRAINT "item_ratings_consumerId_fkey" FOREIGN KEY ("consumerId") REFERENCES "consumers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

