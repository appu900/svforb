-- Saveful Savers S1: markets, effective-dated settings, fee engine, organisation verification.
-- Additive only. Hand-reviewed. Generated with `prisma migrate diff`, then the data section below was added.

-- CreateEnum
CREATE TYPE "MarketStatus" AS ENUM ('DRAFT', 'LIVE', 'NOT_SET_UP');

-- CreateEnum
CREATE TYPE "ModuleKey" AS ENUM ('MFC', 'CONNECT', 'SAVERS', 'SELL_MORE');

-- CreateEnum
CREATE TYPE "FeeType" AS ENUM ('COMMISSION', 'MONTHLY', 'ONBOARDING');

-- CreateEnum
CREATE TYPE "FeeBasis" AS ENUM ('NET_TRANSACTION', 'GROSS_EX_TAX', 'PER_MONTH', 'ONE_OFF');

-- CreateEnum
CREATE TYPE "FeeCalc" AS ENUM ('FLAT_BPS', 'TIERED_MARGINAL', 'FIXED');

-- CreateEnum
CREATE TYPE "AbnStatus" AS ENUM ('UNCHECKED', 'VALID', 'INVALID');

-- CreateEnum
CREATE TYPE "SellMoreVerificationStatus" AS ENUM ('NONE', 'PENDING', 'APPROVED', 'REJECTED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditArea" ADD VALUE 'SAVERS';
ALTER TYPE "AuditArea" ADD VALUE 'MODULES';
ALTER TYPE "AuditArea" ADD VALUE 'COMMERCIAL_SETTINGS';

-- AlterTable
ALTER TABLE "organisations" ADD COLUMN     "timezone" TEXT;

-- AlterTable
ALTER TABLE "sites" ADD COLUMN     "marketCode" TEXT;

-- CreateTable
CREATE TABLE "markets" (
    "id" SERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "taxName" TEXT NOT NULL,
    "taxRateBps" INTEGER NOT NULL,
    "timezoneDefault" TEXT NOT NULL,
    "status" "MarketStatus" NOT NULL DEFAULT 'NOT_SET_UP',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "markets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "market_setting_versions" (
    "id" SERIAL NOT NULL,
    "marketId" INTEGER NOT NULL,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "changedByUserId" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "commissionBps" INTEGER NOT NULL,
    "donationEnabled" BOOLEAN NOT NULL,
    "donationShareBps" INTEGER NOT NULL,
    "donationRecipientName" TEXT,
    "estimatedFeeBps" INTEGER NOT NULL,
    "estimatedFeeFixedMinor" INTEGER NOT NULL,
    "cancellationCutoffMinutes" INTEGER NOT NULL,
    "noShowGraceMinutes" INTEGER NOT NULL,
    "reservationTtlSeconds" INTEGER NOT NULL,
    "issueReportWindowHours" INTEGER NOT NULL,
    "purchaseLimitsEnabled" BOOLEAN NOT NULL,
    "defaultMaxPerCustomer" INTEGER,
    "minBagDiscountBps" INTEGER,
    "minItemDiscountBps" INTEGER,
    "minOrderTotalMinor" INTEGER,
    "noShowFlagThreshold" INTEGER NOT NULL,
    "issueFlagThreshold" INTEGER NOT NULL,
    "flagWindowDays" INTEGER NOT NULL,
    "allergenLabels" JSONB NOT NULL,
    "dateRules" JSONB NOT NULL,

    CONSTRAINT "market_setting_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_schedules" (
    "id" SERIAL NOT NULL,
    "module" "ModuleKey" NOT NULL,
    "marketId" INTEGER NOT NULL,
    "feeType" "FeeType" NOT NULL,
    "basis" "FeeBasis" NOT NULL,
    "calc" "FeeCalc" NOT NULL,
    "rateBps" INTEGER,
    "amountMinor" INTEGER,
    "tiers" JSONB,
    "effectiveFrom" TIMESTAMPTZ(3),
    "reason" TEXT NOT NULL,
    "createdByUserId" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fee_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "org_fee_overrides" (
    "id" SERIAL NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "module" "ModuleKey" NOT NULL,
    "feeType" "FeeType" NOT NULL,
    "calc" "FeeCalc" NOT NULL,
    "rateBps" INTEGER,
    "amountMinor" INTEGER,
    "tiers" JSONB,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdByUserId" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "org_fee_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organisation_verifications" (
    "id" SERIAL NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "abn" TEXT,
    "abnStatus" "AbnStatus" NOT NULL DEFAULT 'UNCHECKED',
    "gstRegistered" BOOLEAN,
    "foodRegistrations" JSONB NOT NULL DEFAULT '[]',
    "insuranceConfirmedAt" TIMESTAMPTZ(3),
    "insuranceConfirmedByUserId" INTEGER,
    "documents" JSONB NOT NULL DEFAULT '[]',
    "sellMoreStatus" "SellMoreVerificationStatus" NOT NULL DEFAULT 'NONE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organisation_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "markets_code_key" ON "markets"("code");

-- CreateIndex
CREATE UNIQUE INDEX "market_setting_versions_marketId_effectiveFrom_key" ON "market_setting_versions"("marketId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "fee_schedules_module_marketId_feeType_effectiveFrom_idx" ON "fee_schedules"("module", "marketId", "feeType", "effectiveFrom");

-- CreateIndex
CREATE INDEX "org_fee_overrides_organisationId_module_feeType_effectiveFr_idx" ON "org_fee_overrides"("organisationId", "module", "feeType", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "organisation_verifications_organisationId_key" ON "organisation_verifications"("organisationId");

-- CreateIndex
CREATE INDEX "sites_marketCode_idx" ON "sites"("marketCode");

-- AddForeignKey
ALTER TABLE "sites" ADD CONSTRAINT "sites_marketCode_fkey" FOREIGN KEY ("marketCode") REFERENCES "markets"("code") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_setting_versions" ADD CONSTRAINT "market_setting_versions_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "markets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_schedules" ADD CONSTRAINT "fee_schedules_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "markets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_fee_overrides" ADD CONSTRAINT "org_fee_overrides_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organisation_verifications" ADD CONSTRAINT "organisation_verifications_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ─── Data (hand-written) ────────────────────────────────────────────────────

-- Market rows must exist before sites can point at them (FK). Settings versions and fee
-- schedules are seeded by prisma/seed-savers.ts. Idempotent.
INSERT INTO "markets" ("code", "name", "currency", "taxName", "taxRateBps", "timezoneDefault", "status", "updatedAt")
VALUES
  ('AU', 'Australia',      'AUD', 'GST', 1000, 'Australia/Melbourne', 'LIVE',       CURRENT_TIMESTAMP),
  ('NZ', 'New Zealand',    'NZD', 'GST', 1500, 'Pacific/Auckland',    'DRAFT',      CURRENT_TIMESTAMP),
  ('UK', 'United Kingdom', 'GBP', 'VAT', 2000, 'Europe/London',       'NOT_SET_UP', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

-- R-MKT-01 backfill: AU organisations' sites belong to the AU market. Others stay null
-- (Region has no NZ/UK; platform admin assigns those later).
UPDATE "sites" s
SET "marketCode" = 'AU'
FROM "organisations" o
WHERE s."organisationId" = o."id"
  AND o."region" = 'AU'
  AND s."marketCode" IS NULL;

-- Organisation timezone: the oldest site that has one...
UPDATE "organisations" o
SET "timezone" = first_site."timezone"
FROM (
  SELECT DISTINCT ON ("organisationId") "organisationId", "timezone"
  FROM "sites"
  WHERE "timezone" IS NOT NULL AND "timezone" <> ''
  ORDER BY "organisationId", "createdAt", "id"
) first_site
WHERE o."id" = first_site."organisationId"
  AND o."timezone" IS NULL;

-- ...else the default of the organisation's market (AU → Australia/Melbourne).
UPDATE "organisations" o
SET "timezone" = m."timezoneDefault"
FROM "markets" m
WHERE o."timezone" IS NULL
  AND o."region"::text = m."code";
