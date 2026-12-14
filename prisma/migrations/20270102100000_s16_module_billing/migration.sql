-- CreateEnum
CREATE TYPE "BillingModel" AS ENUM ('PLAN', 'MODULES');

-- AlterTable
ALTER TABLE "org_subscriptions" ADD COLUMN     "modulesBillingFrom" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "organisations" ADD COLUMN     "billingModel" "BillingModel" NOT NULL DEFAULT 'PLAN';

-- AlterTable
ALTER TABLE "site_modules" ADD COLUMN     "offFrom" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "sites" ADD COLUMN     "billingCode" VARCHAR(40);

-- CreateTable
CREATE TABLE "module_billing_products" (
    "id" SERIAL NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "stripeProductId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "module_billing_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_payment_notices" (
    "id" SERIAL NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "stripeInvoiceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_payment_notices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "module_billing_products_key_key" ON "module_billing_products"("key");

-- CreateIndex
CREATE INDEX "module_billing_products_organisationId_idx" ON "module_billing_products"("organisationId");

-- CreateIndex
CREATE INDEX "billing_payment_notices_organisationId_createdAt_idx" ON "billing_payment_notices"("organisationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "billing_payment_notices_stripeInvoiceId_kind_attempt_key" ON "billing_payment_notices"("stripeInvoiceId", "kind", "attempt");

-- CreateIndex
CREATE INDEX "site_modules_offFrom_idx" ON "site_modules"("offFrom");

