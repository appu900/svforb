-- S10b: My Orders lists by purchaser (CONTRACT §C orders). Additive only. Rollback SQL: DEPLOYMENT.md.

-- CreateIndex
CREATE INDEX "savers_orders_purchaserId_status_collectionStart_idx" ON "savers_orders"("purchaserId", "status", "collectionStart");

