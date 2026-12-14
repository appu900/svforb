-- CreateEnum
CREATE TYPE "ProductKind" AS ENUM ('BAG', 'ITEM');

-- CreateEnum
CREATE TYPE "ProductScope" AS ENUM ('ORG', 'SITE');

-- CreateEnum
CREATE TYPE "FoodType" AS ENUM ('READY_TO_EAT', 'INGREDIENT', 'MIXED');

-- CreateEnum
CREATE TYPE "StorageKind" AS ENUM ('AMBIENT', 'CHILLED', 'FROZEN');

-- CreateEnum
CREATE TYPE "Pathway" AS ENUM ('SAVERS', 'SELL_MORE', 'CONNECT', 'MFC');

-- CreateEnum
CREATE TYPE "StockAllocationStatus" AS ENUM ('ACTIVE', 'RELEASED', 'CONSUMED');

-- CreateEnum
CREATE TYPE "StockMovementType" AS ENUM ('LISTED', 'SOLD', 'WITHDRAWN', 'DONATED', 'RELISTED', 'ADJUSTED');

-- CreateTable
CREATE TABLE "products" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "siteId" INTEGER,
    "scope" "ProductScope" NOT NULL,
    "kind" "ProductKind" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "categoryKey" TEXT NOT NULL,
    "foodType" "FoodType" NOT NULL,
    "imageUrl" TEXT,
    "typicalContents" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "allergens" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "mayContainAllergens" BOOLEAN NOT NULL DEFAULT false,
    "dietary" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "storage" "StorageKind" NOT NULL,
    "storageNotes" TEXT,
    "netWeightKg" DECIMAL(10,3),
    "itemsPerCarton" INTEGER,
    "cartonsPerPallet" INTEGER,
    "sku" TEXT,
    "gtin" TEXT,
    "defaultReferencePriceMinor" INTEGER,
    "defaultSaverPriceMinor" INTEGER,
    "lastListedAt" TIMESTAMPTZ(3),
    "archivedAt" TIMESTAMPTZ(3),
    "createdByUserId" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_balances" (
    "id" SERIAL NOT NULL,
    "productId" INTEGER NOT NULL,
    "siteId" INTEGER NOT NULL,
    "onHandUnits" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "stock_balances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_allocations" (
    "id" SERIAL NOT NULL,
    "productId" INTEGER NOT NULL,
    "siteId" INTEGER NOT NULL,
    "pathway" "Pathway" NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "allocatedUnits" INTEGER NOT NULL,
    "units" INTEGER NOT NULL,
    "consumedUnits" INTEGER NOT NULL DEFAULT 0,
    "releasedUnits" INTEGER NOT NULL DEFAULT 0,
    "status" "StockAllocationStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "stock_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" SERIAL NOT NULL,
    "productId" INTEGER,
    "siteId" INTEGER NOT NULL,
    "type" "StockMovementType" NOT NULL,
    "pathway" "Pathway",
    "units" INTEGER NOT NULL,
    "refType" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "actorUserId" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "products_publicId_key" ON "products"("publicId");

-- CreateIndex
CREATE INDEX "products_organisationId_kind_archivedAt_idx" ON "products"("organisationId", "kind", "archivedAt");

-- CreateIndex
CREATE INDEX "products_siteId_archivedAt_idx" ON "products"("siteId", "archivedAt");

-- CreateIndex
CREATE INDEX "stock_balances_siteId_idx" ON "stock_balances"("siteId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_balances_productId_siteId_key" ON "stock_balances"("productId", "siteId");

-- CreateIndex
CREATE INDEX "stock_allocations_productId_siteId_status_idx" ON "stock_allocations"("productId", "siteId", "status");

-- CreateIndex
CREATE INDEX "stock_allocations_sourceType_sourceId_idx" ON "stock_allocations"("sourceType", "sourceId");

-- CreateIndex
CREATE INDEX "stock_allocations_siteId_idx" ON "stock_allocations"("siteId");

-- CreateIndex
CREATE INDEX "stock_movements_productId_siteId_createdAt_idx" ON "stock_movements"("productId", "siteId", "createdAt");

-- CreateIndex
CREATE INDEX "stock_movements_siteId_createdAt_idx" ON "stock_movements"("siteId", "createdAt");

-- CreateIndex
CREATE INDEX "stock_movements_refType_refId_idx" ON "stock_movements"("refType", "refId");

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_allocations" ADD CONSTRAINT "stock_allocations_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_allocations" ADD CONSTRAINT "stock_allocations_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---- Hand-written (S3): invariants Prisma cannot express ----

-- A SITE product belongs to exactly one site; an ORG (shared library) product to none.
ALTER TABLE "products" ADD CONSTRAINT "products_scope_site_check"
  CHECK (("scope" = 'SITE') = ("siteId" IS NOT NULL));

-- Stock on hand is never negative.
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_on_hand_check" CHECK ("onHandUnits" >= 0);

-- Allocations: committed + consumed + released always equals what was allocated.
ALTER TABLE "stock_allocations" ADD CONSTRAINT "stock_allocations_units_check"
  CHECK ("allocatedUnits" > 0 AND "units" >= 0 AND "consumedUnits" >= 0 AND "releasedUnits" >= 0
         AND "units" + "consumedUnits" + "releasedUnits" = "allocatedUnits");
