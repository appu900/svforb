-- CreateEnum
CREATE TYPE "SaversListingStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'LIVE', 'PAUSED', 'SOLD_OUT', 'ENDED', 'WITHDRAWN', 'REMOVED');

-- CreateEnum
CREATE TYPE "FoodDateType" AS ENUM ('USE_BY', 'BEST_BEFORE', 'NOT_APPLICABLE');

-- CreateEnum
CREATE TYPE "PauseReason" AS ENUM ('BUSINESS', 'MODULE_OFF', 'ADMIN_SUSPENDED', 'STORE_CLOSED');

-- CreateEnum
CREATE TYPE "ListingDeclarationKind" AS ENUM ('PUBLISH', 'RELIST', 'DONATE');

-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'DELIVERED', 'FAILED', 'DEAD');

-- CreateTable
CREATE TABLE "savers_listings" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "siteId" INTEGER NOT NULL,
    "productId" INTEGER,
    "relistOfId" INTEGER,
    "rootListingId" INTEGER,
    "snapshotGroupId" INTEGER,
    "snapshotClusterId" INTEGER,
    "snapshotTerritoryId" INTEGER,
    "kind" "ProductKind" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "imageUrl" TEXT,
    "categoryKey" TEXT NOT NULL,
    "foodType" "FoodType" NOT NULL,
    "allergens" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "mayContainAllergens" BOOLEAN NOT NULL DEFAULT false,
    "dietary" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "typicalContents" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "storage" "StorageKind" NOT NULL,
    "instructions" TEXT,
    "referencePriceMinor" INTEGER NOT NULL,
    "saverPriceMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "quantityTotal" INTEGER NOT NULL,
    "quantitySold" INTEGER NOT NULL DEFAULT 0,
    "quantityReserved" INTEGER NOT NULL DEFAULT 0,
    "quantityWithdrawn" INTEGER NOT NULL DEFAULT 0,
    "maxPerCustomer" INTEGER,
    "batchNumber" TEXT,
    "availableFrom" TIMESTAMPTZ(3) NOT NULL,
    "collectionStart" TIMESTAMPTZ(3) NOT NULL,
    "collectionEnd" TIMESTAMPTZ(3) NOT NULL,
    "foodDateType" "FoodDateType" NOT NULL,
    "foodDate" DATE,
    "foodDateTime" TEXT,
    "status" "SaversListingStatus" NOT NULL DEFAULT 'DRAFT',
    "pausedReason" "PauseReason",
    "saveAsProduct" BOOLEAN NOT NULL DEFAULT false,
    "publishedAt" TIMESTAMPTZ(3),
    "firstLiveAt" TIMESTAMPTZ(3),
    "expiringNotifiedAt" TIMESTAMPTZ(3),
    "endedAt" TIMESTAMPTZ(3),
    "location" geography(Point, 4326),
    "recurringRuleId" INTEGER,
    "createdByUserId" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "savers_listings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_declarations" (
    "id" SERIAL NOT NULL,
    "listingId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "kind" "ListingDeclarationKind" NOT NULL,
    "termsVersion" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "acceptedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "listing_declarations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_events" (
    "id" SERIAL NOT NULL,
    "listingId" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "actorUserId" INTEGER,
    "before" JSONB,
    "after" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "listing_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" SERIAL NOT NULL,
    "eventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "aggregateType" TEXT NOT NULL,
    "aggregateId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "savers_listings_publicId_key" ON "savers_listings"("publicId");

-- CreateIndex
CREATE INDEX "savers_listings_status_collectionEnd_idx" ON "savers_listings"("status", "collectionEnd");

-- CreateIndex
CREATE INDEX "savers_listings_status_availableFrom_idx" ON "savers_listings"("status", "availableFrom");

-- CreateIndex
CREATE INDEX "savers_listings_location_gist_idx" ON "savers_listings" USING GIST ("location");

-- CreateIndex
CREATE INDEX "savers_listings_live_idx" ON "savers_listings"("collectionEnd") WHERE (status = 'LIVE'::"SaversListingStatus");

-- CreateIndex
CREATE INDEX "savers_listings_siteId_status_collectionStart_idx" ON "savers_listings"("siteId", "status", "collectionStart");

-- CreateIndex
CREATE INDEX "savers_listings_organisationId_status_idx" ON "savers_listings"("organisationId", "status");

-- CreateIndex
CREATE INDEX "savers_listings_productId_idx" ON "savers_listings"("productId");

-- CreateIndex
CREATE INDEX "savers_listings_rootListingId_idx" ON "savers_listings"("rootListingId");

-- CreateIndex
CREATE INDEX "savers_listings_snapshotGroupId_idx" ON "savers_listings"("snapshotGroupId");

-- CreateIndex
CREATE INDEX "savers_listings_snapshotClusterId_idx" ON "savers_listings"("snapshotClusterId");

-- CreateIndex
CREATE INDEX "savers_listings_snapshotTerritoryId_idx" ON "savers_listings"("snapshotTerritoryId");

-- CreateIndex
CREATE INDEX "listing_declarations_listingId_idx" ON "listing_declarations"("listingId");

-- CreateIndex
CREATE INDEX "listing_events_listingId_createdAt_idx" ON "listing_events"("listingId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_events_eventId_key" ON "outbox_events"("eventId");

-- CreateIndex
CREATE INDEX "outbox_events_status_nextAttemptAt_idx" ON "outbox_events"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "outbox_events_aggregateType_aggregateId_idx" ON "outbox_events"("aggregateType", "aggregateId");

-- AddForeignKey
ALTER TABLE "savers_listings" ADD CONSTRAINT "savers_listings_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "savers_listings" ADD CONSTRAINT "savers_listings_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "savers_listings" ADD CONSTRAINT "savers_listings_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_declarations" ADD CONSTRAINT "listing_declarations_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "savers_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_events" ADD CONSTRAINT "listing_events_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "savers_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CHECKs Prisma cannot express (R-INV-02, R-LST-01, R-LST-03). The GIST index on "location" above is declared in
-- the schema so later diffs keep it.
ALTER TABLE "savers_listings" ADD CONSTRAINT "savers_listings_quantities_check" CHECK (
  "quantityTotal" >= 1
  AND "quantitySold" >= 0 AND "quantityReserved" >= 0 AND "quantityWithdrawn" >= 0
  AND "quantitySold" + "quantityReserved" + "quantityWithdrawn" <= "quantityTotal"
);
ALTER TABLE "savers_listings" ADD CONSTRAINT "savers_listings_prices_check" CHECK (
  "saverPriceMinor" > 0 AND "saverPriceMinor" < "referencePriceMinor"
);
ALTER TABLE "savers_listings" ADD CONSTRAINT "savers_listings_window_check" CHECK (
  "collectionEnd" > "collectionStart"
);
