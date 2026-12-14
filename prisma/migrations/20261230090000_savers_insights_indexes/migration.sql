-- S12c (SPEC §12, MILESTONES S12 task 5): indexes for the Savers insights and payments queries. Additive only: new
-- indexes on Savers tables (no existing data changes; existing features unaffected).

-- CreateIndex
CREATE INDEX "savers_listings_organisationId_collectionStart_idx" ON "savers_listings"("organisationId", "collectionStart");

-- CreateIndex
CREATE INDEX "savers_orders_organisationId_collectionStart_idx" ON "savers_orders"("organisationId", "collectionStart");

-- CreateIndex
CREATE INDEX "savers_orders_organisationId_cancelledAt_idx" ON "savers_orders"("organisationId", "cancelledAt");
