-- Saveful Savers S2: module registry, org/site switches, module prices, Sell More agreement, canSell/canBuy.
-- Additive only. Hand-reviewed. Generated with `prisma migrate diff`, then the data section below was added.

-- CreateEnum
CREATE TYPE "ModuleScope" AS ENUM ('SITE', 'ORG');

-- CreateEnum
CREATE TYPE "ModuleBillingKind" AS ENUM ('PER_SITE_MONTHLY', 'COMMISSION', 'ORG_MONTHLY');

-- CreateEnum
CREATE TYPE "ModulePriceKey" AS ENUM ('MFC', 'CONNECT', 'MFC_CONNECT', 'SELL_MORE');

-- AlterTable
ALTER TABLE "org_membership" ADD COLUMN     "canBuy" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "canSell" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "product_module_defs" (
    "key" "ModuleKey" NOT NULL,
    "name" TEXT NOT NULL,
    "scope" "ModuleScope" NOT NULL,
    "billingKind" "ModuleBillingKind" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "product_module_defs_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "org_modules" (
    "id" SERIAL NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "module" "ModuleKey" NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "updatedByUserId" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "org_modules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site_modules" (
    "id" SERIAL NOT NULL,
    "siteId" INTEGER NOT NULL,
    "module" "ModuleKey" NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "updatedByUserId" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "site_modules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "module_prices" (
    "id" SERIAL NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "siteId" INTEGER,
    "priceKey" "ModulePriceKey" NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'AUD',
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdByUserId" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "module_prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_agreements" (
    "id" SERIAL NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "monthlyFeeMinor" INTEGER NOT NULL,
    "creditAgainstCommission" BOOLEAN NOT NULL,
    "commissionBps" INTEGER NOT NULL,
    "onboardingFeeMinor" INTEGER NOT NULL,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdByUserId" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_more_agreements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "org_modules_organisationId_module_key" ON "org_modules"("organisationId", "module");

-- CreateIndex
CREATE UNIQUE INDEX "site_modules_siteId_module_key" ON "site_modules"("siteId", "module");

-- CreateIndex
CREATE INDEX "module_prices_organisationId_priceKey_effectiveFrom_idx" ON "module_prices"("organisationId", "priceKey", "effectiveFrom");

-- CreateIndex
CREATE INDEX "module_prices_siteId_idx" ON "module_prices"("siteId");

-- CreateIndex
CREATE INDEX "sell_more_agreements_organisationId_effectiveFrom_idx" ON "sell_more_agreements"("organisationId", "effectiveFrom");

-- AddForeignKey
ALTER TABLE "org_modules" ADD CONSTRAINT "org_modules_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "site_modules" ADD CONSTRAINT "site_modules_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "module_prices" ADD CONSTRAINT "module_prices_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "module_prices" ADD CONSTRAINT "module_prices_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_agreements" ADD CONSTRAINT "sell_more_agreements_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ─── Data (hand-written) ────────────────────────────────────────────────────

-- Module registry (R-MOD-01). Idempotent.
INSERT INTO "product_module_defs" ("key", "name", "scope", "billingKind", "isActive") VALUES
  ('MFC',       'Make Food Count', 'SITE', 'PER_SITE_MONTHLY', true),
  ('CONNECT',   'Saveful Connect', 'SITE', 'PER_SITE_MONTHLY', true),
  ('SAVERS',    'Saveful Savers',  'SITE', 'COMMISSION',       true),
  ('SELL_MORE', 'Sell More',       'ORG',  'ORG_MONTHLY',      true)
ON CONFLICT ("key") DO NOTHING;

-- Keep behaviour unchanged: organisations whose current plan entitles MFC / CONNECT get those
-- switches ON (COMPLETE grants both). Entitling statuses = TRIALING, ACTIVE (ENTITLING_STATUSES).
INSERT INTO "org_modules" ("organisationId", "module", "enabled", "updatedAt")
SELECT s."organisationId", m."module"::"ModuleKey", true, CURRENT_TIMESTAMP
FROM "org_subscriptions" s
JOIN "subscription_plans" p ON p."id" = s."planId"
CROSS JOIN (VALUES ('MFC'), ('CONNECT')) AS m("module")
WHERE s."status" IN ('TRIALING', 'ACTIVE')
  AND (p."module" = 'COMPLETE' OR p."module"::text = m."module")
ON CONFLICT ("organisationId", "module") DO NOTHING;
