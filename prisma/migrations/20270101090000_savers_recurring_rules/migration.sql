-- CreateEnum
CREATE TYPE "RecurringOccurrenceStatus" AS ENUM ('PENDING', 'AWAITING_CONFIRMATION', 'PUBLISHED', 'SKIPPED');

-- AlterEnum
ALTER TYPE "ListingDeclarationKind" ADD VALUE 'RECURRING';

-- CreateTable
CREATE TABLE "recurring_listing_rules" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "siteId" INTEGER NOT NULL,
    "productId" INTEGER,
    "kind" "ProductKind" NOT NULL,
    "template" JSONB NOT NULL,
    "daysOfWeek" INTEGER[],
    "windowStartLocal" TEXT NOT NULL,
    "windowEndLocal" TEXT NOT NULL,
    "availableFromLocal" TEXT,
    "foodDateOffsetDays" INTEGER NOT NULL DEFAULT 0,
    "nextOccurrenceDate" DATE,
    "generateAt" TIMESTAMPTZ(3),
    "autoPublish" BOOLEAN NOT NULL DEFAULT false,
    "declarationRenewedAt" TIMESTAMPTZ(3),
    "declarationUserId" INTEGER,
    "declarationTermsVersion" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "deletedAt" TIMESTAMPTZ(3),
    "idempotencyKey" TEXT,
    "requestHash" TEXT,
    "createdByUserId" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "recurring_listing_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recurring_listing_occurrences" (
    "id" SERIAL NOT NULL,
    "ruleId" INTEGER NOT NULL,
    "occurrenceDate" DATE NOT NULL,
    "collectionStart" TIMESTAMPTZ(3) NOT NULL,
    "collectionEnd" TIMESTAMPTZ(3) NOT NULL,
    "status" "RecurringOccurrenceStatus" NOT NULL DEFAULT 'PENDING',
    "listingId" INTEGER,
    "reason" TEXT,
    "notifiedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "recurring_listing_occurrences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "recurring_listing_rules_publicId_key" ON "recurring_listing_rules"("publicId");

-- CreateIndex
CREATE INDEX "recurring_listing_rules_active_generateAt_idx" ON "recurring_listing_rules"("active", "generateAt");

-- CreateIndex
CREATE INDEX "recurring_listing_rules_organisationId_siteId_idx" ON "recurring_listing_rules"("organisationId", "siteId");

-- CreateIndex
CREATE INDEX "recurring_listing_rules_siteId_idx" ON "recurring_listing_rules"("siteId");

-- CreateIndex
CREATE INDEX "recurring_listing_rules_productId_idx" ON "recurring_listing_rules"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "recurring_listing_rules_organisationId_idempotencyKey_key" ON "recurring_listing_rules"("organisationId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "recurring_listing_occurrences_status_collectionEnd_idx" ON "recurring_listing_occurrences"("status", "collectionEnd");

-- CreateIndex
CREATE INDEX "recurring_listing_occurrences_listingId_idx" ON "recurring_listing_occurrences"("listingId");

-- CreateIndex
CREATE UNIQUE INDEX "recurring_listing_occurrences_ruleId_occurrenceDate_key" ON "recurring_listing_occurrences"("ruleId", "occurrenceDate");

-- AddForeignKey
ALTER TABLE "recurring_listing_rules" ADD CONSTRAINT "recurring_listing_rules_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_listing_rules" ADD CONSTRAINT "recurring_listing_rules_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_listing_occurrences" ADD CONSTRAINT "recurring_listing_occurrences_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "recurring_listing_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_listing_occurrences" ADD CONSTRAINT "recurring_listing_occurrences_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "savers_listings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

