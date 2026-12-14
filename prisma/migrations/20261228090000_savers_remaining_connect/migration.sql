-- S11a: remaining food (B16), Connect handoff (R-CON-02), outcome recipient (R-CON-03). Additive only.
-- AlterTable
ALTER TABLE "food_outcomes" ADD COLUMN     "recipientOrganisationId" INTEGER;

-- AlterTable
ALTER TABLE "savers_listings" ADD COLUMN     "quantityNoShowReleased" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "savers_connect_links" (
    "id" SERIAL NOT NULL,
    "saversListingId" INTEGER NOT NULL,
    "foodListingId" INTEGER NOT NULL,
    "units" INTEGER NOT NULL,
    "weightKg" DECIMAL(10,3) NOT NULL,
    "createdByUserId" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "savers_connect_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "savers_connect_links_foodListingId_key" ON "savers_connect_links"("foodListingId");

-- CreateIndex
CREATE INDEX "savers_connect_links_saversListingId_idx" ON "savers_connect_links"("saversListingId");

-- AddForeignKey
ALTER TABLE "savers_connect_links" ADD CONSTRAINT "savers_connect_links_saversListingId_fkey" FOREIGN KEY ("saversListingId") REFERENCES "savers_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "savers_connect_links" ADD CONSTRAINT "savers_connect_links_foodListingId_fkey" FOREIGN KEY ("foodListingId") REFERENCES "food_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

