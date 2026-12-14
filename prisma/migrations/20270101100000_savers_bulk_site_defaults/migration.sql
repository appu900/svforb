-- CreateEnum
CREATE TYPE "SaversBulkRequestStatus" AS ENUM ('RUNNING', 'COMPLETED');

-- CreateTable
CREATE TABLE "site_savers_defaults" (
    "id" SERIAL NOT NULL,
    "siteId" INTEGER NOT NULL,
    "defaultWindowStartLocal" TEXT,
    "defaultWindowEndLocal" TEXT,
    "collectionInstructions" TEXT,
    "collectionDays" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "collectionStartLocal" TEXT,
    "collectionEndLocal" TEXT,
    "updatedByUserId" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "site_savers_defaults_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "savers_bulk_listing_requests" (
    "id" SERIAL NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "siteId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "status" "SaversBulkRequestStatus" NOT NULL DEFAULT 'RUNNING',
    "result" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "savers_bulk_listing_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "site_savers_defaults_siteId_key" ON "site_savers_defaults"("siteId");

-- CreateIndex
CREATE INDEX "savers_bulk_listing_requests_createdAt_idx" ON "savers_bulk_listing_requests"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "savers_bulk_listing_requests_organisationId_idempotencyKey_key" ON "savers_bulk_listing_requests"("organisationId", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "site_savers_defaults" ADD CONSTRAINT "site_savers_defaults_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

