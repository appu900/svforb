-- AlterTable
ALTER TABLE "savers_orders" ADD COLUMN     "noShowConsumerId" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "consumer_flags_open_key" ON "consumer_flags"("consumerId", "reason") WHERE (status = 'OPEN'::"ConsumerFlagStatus");

-- CreateIndex
CREATE INDEX "savers_orders_status_collectionEnd_idx" ON "savers_orders"("status", "collectionEnd");

-- CreateIndex
CREATE INDEX "savers_orders_payoutState_updatedAt_idx" ON "savers_orders"("payoutState", "updatedAt");

-- CreateIndex
CREATE INDEX "savers_orders_noShowConsumerId_noShowAt_idx" ON "savers_orders"("noShowConsumerId", "noShowAt");

