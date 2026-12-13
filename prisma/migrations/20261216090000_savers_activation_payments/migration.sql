-- CreateEnum
CREATE TYPE "StripeWebhookSource" AS ENUM ('BILLING', 'PLATFORM', 'CONNECT');

-- CreateEnum
CREATE TYPE "SaversActivationStatus" AS ENUM ('NOT_STARTED', 'PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "PaymentProviderKey" AS ENUM ('STRIPE', 'FAKE');

-- CreateEnum
CREATE TYPE "PaymentRecordStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED');

-- AlterTable
ALTER TABLE "stripe_webhook_events" ADD COLUMN     "source" "StripeWebhookSource" NOT NULL DEFAULT 'BILLING';

-- CreateTable
CREATE TABLE "savers_activations" (
    "id" SERIAL NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "status" "SaversActivationStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "termsVersion" TEXT,
    "acceptedByUserId" INTEGER,
    "acceptedAt" TIMESTAMPTZ(3),
    "commissionBpsShown" INTEGER,
    "ip" TEXT,
    "userAgent" TEXT,
    "activatedAt" TIMESTAMPTZ(3),
    "foodSafetyDeclaredAt" TIMESTAMPTZ(3),
    "foodSafetyDeclaredByUserId" INTEGER,
    "foodSafetyDeclarationText" TEXT,
    "saversSuspendedAt" TIMESTAMPTZ(3),
    "saversSuspendedReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "savers_activations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "savers_sites" (
    "id" SERIAL NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "siteId" INTEGER NOT NULL,
    "selectedByUserId" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "savers_sites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_accounts" (
    "id" SERIAL NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "provider" "PaymentProviderKey" NOT NULL,
    "providerAccountId" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "chargesEnabled" BOOLEAN NOT NULL DEFAULT false,
    "payoutsEnabled" BOOLEAN NOT NULL DEFAULT false,
    "detailsSubmitted" BOOLEAN NOT NULL DEFAULT false,
    "requirementsDue" JSONB NOT NULL DEFAULT '[]',
    "payoutsLostAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payout_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_records" (
    "id" SERIAL NOT NULL,
    "orderId" INTEGER NOT NULL,
    "provider" "PaymentProviderKey" NOT NULL,
    "providerPaymentId" TEXT NOT NULL,
    "status" "PaymentRecordStatus" NOT NULL DEFAULT 'PENDING',
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "feeMinor" INTEGER,
    "chargeId" TEXT,
    "balanceTxnId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payment_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_payment_methods" (
    "id" SERIAL NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "provider" "PaymentProviderKey" NOT NULL,
    "providerCustomerId" TEXT NOT NULL,
    "providerPaymentMethodId" TEXT,
    "brand" TEXT,
    "last4" TEXT,
    "expMonth" INTEGER,
    "expYear" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "business_payment_methods_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "savers_activations_organisationId_key" ON "savers_activations"("organisationId");

-- CreateIndex
CREATE INDEX "savers_activations_status_idx" ON "savers_activations"("status");

-- CreateIndex
CREATE UNIQUE INDEX "savers_sites_siteId_key" ON "savers_sites"("siteId");

-- CreateIndex
CREATE INDEX "savers_sites_organisationId_idx" ON "savers_sites"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "payout_accounts_organisationId_key" ON "payout_accounts"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "payout_accounts_providerAccountId_key" ON "payout_accounts"("providerAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "payment_records_providerPaymentId_key" ON "payment_records"("providerPaymentId");

-- CreateIndex
CREATE INDEX "payment_records_orderId_idx" ON "payment_records"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "business_payment_methods_organisationId_key" ON "business_payment_methods"("organisationId");

-- AddForeignKey
ALTER TABLE "savers_activations" ADD CONSTRAINT "savers_activations_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "savers_sites" ADD CONSTRAINT "savers_sites_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "savers_sites" ADD CONSTRAINT "savers_sites_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_accounts" ADD CONSTRAINT "payout_accounts_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_payment_methods" ADD CONSTRAINT "business_payment_methods_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---- Hand-ordered (S4): StripeWebhookEvent dedupe becomes per endpoint ----
-- The new (source, stripeEventId) unique index is created BEFORE the old stripeEventId one is dropped, so billing
-- webhooks are never without a dedupe key while this runs. Existing rows all get source = BILLING (column default).
CREATE UNIQUE INDEX "stripe_webhook_events_source_stripeEventId_key" ON "stripe_webhook_events"("source", "stripeEventId");
DROP INDEX "stripe_webhook_events_stripeEventId_key";
