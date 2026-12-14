-- CreateEnum
CREATE TYPE "PaymentFailureReason" AS ENUM ('DECLINED', 'CANCELLED', 'EXPIRED', 'STOCK_GONE');

-- AlterTable
ALTER TABLE "savers_orders" ADD COLUMN     "paymentFailureReason" "PaymentFailureReason";

-- CreateIndex
CREATE UNIQUE INDEX "collection_codes_site_active_key" ON "collection_codes"("siteId", "codeHash") WHERE (status = 'ACTIVE'::"CollectionCodeStatus");

