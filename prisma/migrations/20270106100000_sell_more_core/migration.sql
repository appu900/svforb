-- SM1–SM9: every Sell More table (docs/savers/sell-more/SPEC.md §14). Additive only.
-- CreateEnum
CREATE TYPE "SellMoreBusinessType" AS ENUM ('GROWER', 'MANUFACTURER', 'WHOLESALER', 'DISTRIBUTOR', 'RETAILER', 'FOOD_SERVICE', 'BIOENERGY', 'FOOD_RECOVERY', 'OTHER');

-- CreateEnum
CREATE TYPE "StockLotCondition" AS ENUM ('GOOD', 'DAMAGED_PACKAGING', 'OTHER');

-- CreateEnum
CREATE TYPE "StockLotSurplusReason" AS ENUM ('PRODUCTION_OVERRUN', 'SHORT_DATED', 'CANCELLED_ORDER', 'PACKAGING_CHANGE', 'COSMETIC', 'SEASONAL', 'OTHER');

-- CreateEnum
CREATE TYPE "SellMoreDocumentPurpose" AS ENUM ('LOT', 'INVOICE', 'DELIVERY_PHOTO');

-- CreateEnum
CREATE TYPE "SellMoreDocumentKind" AS ENUM ('SPEC_SHEET', 'FOOD_SAFETY', 'LAB_TEST', 'PHOTO', 'INVOICE', 'OTHER');

-- CreateEnum
CREATE TYPE "SellMoreDocumentStatus" AS ENUM ('PENDING', 'READY');

-- CreateEnum
CREATE TYPE "SellMoreListingStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'LIVE', 'PAUSED', 'SOLD_OUT', 'ENDED', 'REMOVED');

-- CreateEnum
CREATE TYPE "SellMorePauseReason" AS ENUM ('SELLER', 'MODULE_OFF', 'SUSPENDED', 'FEES_OVERDUE');

-- CreateEnum
CREATE TYPE "SellMoreFoodUse" AS ENUM ('HUMAN', 'NOT_HUMAN');

-- CreateEnum
CREATE TYPE "SellMoreFormatKey" AS ENUM ('UNIT', 'CARTON', 'PALLET', 'WHOLE_LOT');

-- CreateEnum
CREATE TYPE "SellMoreFormatStatus" AS ENUM ('ACTIVE', 'PRICE_NEEDED');

-- CreateEnum
CREATE TYPE "SellMoreBuyerAction" AS ENUM ('BUY_NOW', 'OFFER', 'QUESTION');

-- CreateEnum
CREATE TYPE "SellMoreDeliveryMethod" AS ENUM ('BUYER_COLLECTS', 'THIRD_PARTY_FREIGHT', 'SELLER_DELIVERS');

-- CreateEnum
CREATE TYPE "SellMoreFreightPayer" AS ENUM ('BUYER', 'SELLER', 'AGREE_PER_ORDER');

-- CreateEnum
CREATE TYPE "SellMoreResaleLimit" AS ENUM ('NOT_FOR_RETAIL', 'FOOD_SERVICE_ONLY');

-- CreateEnum
CREATE TYPE "SellMoreComparisonType" AS ENUM ('NORMAL_WHOLESALE', 'LAST_INVOICE', 'LIST_PRICE');

-- CreateEnum
CREATE TYPE "SellMoreSide" AS ENUM ('SELLER', 'BUYER');

-- CreateEnum
CREATE TYPE "SellMoreHoldStatus" AS ENUM ('ACTIVE', 'RELEASED', 'SOLD');

-- CreateEnum
CREATE TYPE "SellMoreOfferStatus" AS ENUM ('OPEN', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "SellMoreOrderStatus" AS ENUM ('REQUESTED', 'CONFIRMED', 'INVOICED', 'DISPATCHED', 'DELIVERED', 'COMPLETED', 'REJECTED', 'DECLINED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SellMoreDeliveryReason" AS ENUM ('SHORT', 'DAMAGED', 'QUALITY', 'WRONG_PRODUCT');

-- CreateEnum
CREATE TYPE "SellMoreThreadKind" AS ENUM ('LISTING', 'ORDER');

-- CreateEnum
CREATE TYPE "SellMoreFlagStatus" AS ENUM ('OPEN', 'HIDDEN', 'KEPT');

-- CreateEnum
CREATE TYPE "SellMoreChargeKind" AS ENUM ('COMMISSION', 'TOP_UP', 'ONBOARDING', 'CREDIT');

-- CreateEnum
CREATE TYPE "SellMoreChargeStatus" AS ENUM ('SCHEDULED', 'PAID', 'RETRYING', 'FAILED', 'WAIVED', 'INVOICED');

-- CreateEnum
CREATE TYPE "SellMoreLeftoverKey" AS ENUM ('SELL_AGAIN', 'SAVERS', 'CONNECT', 'RECORD');

-- CreateEnum
CREATE TYPE "SellMoreLeftoverStatus" AS ENUM ('PENDING', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SellMoreDisposal" AS ENUM ('ANIMAL_FEED', 'COMPOST', 'LANDFILL', 'OTHER');

-- CreateEnum
CREATE TYPE "SellMoreNoticeStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- AlterEnum
ALTER TYPE "SellMoreVerificationStatus" ADD VALUE 'SUSPENDED';

-- CreateTable
CREATE TABLE "sell_more_market_settings" (
    "id" SERIAL NOT NULL,
    "marketId" INTEGER NOT NULL,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "changedByUserId" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "minimumOrderMinor" INTEGER NOT NULL,
    "savingLimitPercent" INTEGER NOT NULL,
    "freeMonths" INTEGER NOT NULL DEFAULT 0,
    "answerHours" INTEGER NOT NULL,
    "maxRounds" INTEGER NOT NULL,
    "confirmBusinessDays" INTEGER NOT NULL,
    "holidays" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "openRequestLimit" INTEGER NOT NULL,
    "notHumanEnabled" BOOLEAN NOT NULL DEFAULT false,
    "notHumanStates" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "notHumanBusinessTypes" "SellMoreBusinessType"[] DEFAULT ARRAY[]::"SellMoreBusinessType"[],
    "termsVersion" TEXT NOT NULL,
    "termsUrl" TEXT,

    CONSTRAINT "sell_more_market_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_org_terms" (
    "id" SERIAL NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "invoicedMonthly" BOOLEAN NOT NULL,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdByUserId" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_more_org_terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_profiles" (
    "id" SERIAL NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "isSeller" BOOLEAN NOT NULL DEFAULT false,
    "isBuyer" BOOLEAN NOT NULL DEFAULT false,
    "businessType" "SellMoreBusinessType",
    "contactName" TEXT,
    "contactPhone" TEXT,
    "contactEmail" TEXT,
    "termsVersion" TEXT,
    "termsAcceptedAt" TIMESTAMPTZ(3),
    "termsAcceptedByUserId" INTEGER,
    "submittedAt" TIMESTAMPTZ(3),
    "submittedByUserId" INTEGER,
    "reviewedAt" TIMESTAMPTZ(3),
    "reviewedByUserId" INTEGER,
    "reason" TEXT,
    "sellerApprovedAt" TIMESTAMPTZ(3),
    "feesBlockedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sell_more_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_lots" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "siteId" INTEGER NOT NULL,
    "productId" INTEGER NOT NULL,
    "batchNumber" TEXT NOT NULL,
    "batchKey" TEXT NOT NULL,
    "foodDateType" "FoodDateType" NOT NULL,
    "foodDate" DATE,
    "condition" "StockLotCondition" NOT NULL,
    "conditionNote" TEXT,
    "surplusReason" "StockLotSurplusReason" NOT NULL,
    "locationNote" TEXT,
    "unitsPerCarton" INTEGER,
    "cartonsPerPallet" INTEGER,
    "netWeightKg" DECIMAL(10,3),
    "totalUnits" INTEGER NOT NULL,
    "listedUnits" INTEGER NOT NULL DEFAULT 0,
    "soldUnits" INTEGER NOT NULL DEFAULT 0,
    "movedOutUnits" INTEGER NOT NULL DEFAULT 0,
    "pendingReturnUnits" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdByUserId" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "stock_lots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_documents" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "purpose" "SellMoreDocumentPurpose" NOT NULL,
    "kind" "SellMoreDocumentKind" NOT NULL DEFAULT 'OTHER',
    "status" "SellMoreDocumentStatus" NOT NULL DEFAULT 'PENDING',
    "s3Key" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "lotId" INTEGER,
    "orderId" INTEGER,
    "createdByUserId" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_more_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_listings" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "siteId" INTEGER NOT NULL,
    "productId" INTEGER NOT NULL,
    "lotId" INTEGER NOT NULL,
    "sourceListingId" INTEGER,
    "rootListingId" INTEGER,
    "snapshotGroupId" INTEGER,
    "snapshotClusterId" INTEGER,
    "snapshotTerritoryId" INTEGER,
    "marketCode" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "status" "SellMoreListingStatus" NOT NULL DEFAULT 'DRAFT',
    "pauseReason" "SellMorePauseReason",
    "step" INTEGER NOT NULL DEFAULT 1,
    "title" TEXT NOT NULL,
    "imageUrl" TEXT,
    "categoryKey" TEXT NOT NULL,
    "storage" "StorageKind" NOT NULL,
    "storageNotes" TEXT,
    "allergens" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sku" TEXT,
    "netWeightKg" DECIMAL(10,3),
    "batchNumber" TEXT NOT NULL,
    "foodDateType" "FoodDateType" NOT NULL,
    "foodDate" DATE,
    "conditionNote" TEXT,
    "unitsPerCarton" INTEGER,
    "cartonsPerPallet" INTEGER,
    "state" TEXT,
    "foodUse" "SellMoreFoodUse" NOT NULL DEFAULT 'HUMAN',
    "totalUnits" INTEGER NOT NULL,
    "heldUnits" INTEGER NOT NULL DEFAULT 0,
    "soldUnits" INTEGER NOT NULL DEFAULT 0,
    "withdrawnUnits" INTEGER NOT NULL DEFAULT 0,
    "buyersCan" "SellMoreBuyerAction"[] DEFAULT ARRAY[]::"SellMoreBuyerAction"[],
    "minimumOrderMinor" INTEGER NOT NULL,
    "comparisonType" "SellMoreComparisonType",
    "comparisonFormat" "SellMoreFormatKey",
    "comparisonPriceMinor" INTEGER,
    "genuineConfirmed" BOOLEAN NOT NULL DEFAULT false,
    "savingHiddenAt" TIMESTAMPTZ(3),
    "availableFrom" DATE,
    "availableUntil" DATE,
    "startsAt" TIMESTAMPTZ(3),
    "endsAt" TIMESTAMPTZ(3),
    "pickupDays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "pickupFrom" TEXT,
    "pickupTo" TEXT,
    "deliveryMethods" "SellMoreDeliveryMethod"[] DEFAULT ARRAY[]::"SellMoreDeliveryMethod"[],
    "freightPaidBy" "SellMoreFreightPayer",
    "loadingNotes" TEXT,
    "buyerStates" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "hideSellerName" BOOLEAN NOT NULL DEFAULT false,
    "hiddenDescription" TEXT,
    "resaleLimits" "SellMoreResaleLimit"[] DEFAULT ARRAY[]::"SellMoreResaleLimit"[],
    "pricePerKgMinor" INTEGER,
    "location" geography(Point, 4326),
    "publishedAt" TIMESTAMPTZ(3),
    "endedAt" TIMESTAMPTZ(3),
    "createdByUserId" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sell_more_listings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_listing_formats" (
    "id" SERIAL NOT NULL,
    "listingId" INTEGER NOT NULL,
    "format" "SellMoreFormatKey" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "priceMinor" INTEGER NOT NULL,
    "minQuantity" INTEGER NOT NULL DEFAULT 1,
    "multipleOf" INTEGER,
    "status" "SellMoreFormatStatus" NOT NULL DEFAULT 'ACTIVE',
    "pricedUnits" INTEGER,

    CONSTRAINT "sell_more_listing_formats_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_declarations" (
    "id" SERIAL NOT NULL,
    "listingId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "termsVersion" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "commissionText" TEXT NOT NULL,
    "acceptedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_more_declarations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_listing_events" (
    "id" SERIAL NOT NULL,
    "listingId" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "actorUserId" INTEGER,
    "data" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_more_listing_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_stock_holds" (
    "id" SERIAL NOT NULL,
    "listingId" INTEGER NOT NULL,
    "units" INTEGER NOT NULL,
    "status" "SellMoreHoldStatus" NOT NULL DEFAULT 'ACTIVE',
    "committed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sell_more_stock_holds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_offers" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "listingId" INTEGER NOT NULL,
    "sellerOrganisationId" INTEGER NOT NULL,
    "sellerSiteId" INTEGER NOT NULL,
    "buyerOrganisationId" INTEGER NOT NULL,
    "buyerSiteId" INTEGER NOT NULL,
    "buyerUserId" INTEGER NOT NULL,
    "holdId" INTEGER NOT NULL,
    "format" "SellMoreFormatKey" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "units" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "askingMinor" INTEGER NOT NULL,
    "currentMinor" INTEGER NOT NULL,
    "status" "SellMoreOfferStatus" NOT NULL DEFAULT 'OPEN',
    "turn" "SellMoreSide" NOT NULL,
    "buyerRounds" INTEGER NOT NULL DEFAULT 1,
    "sellerRounds" INTEGER NOT NULL DEFAULT 0,
    "maxRounds" INTEGER NOT NULL,
    "deliveryMethod" "SellMoreDeliveryMethod" NOT NULL,
    "freightPaidBy" "SellMoreFreightPayer" NOT NULL,
    "resaleLimits" "SellMoreResaleLimit"[] DEFAULT ARRAY[]::"SellMoreResaleLimit"[],
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "remindedAt" TIMESTAMPTZ(3),
    "closedAt" TIMESTAMPTZ(3),
    "closeReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sell_more_offers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_offer_rounds" (
    "id" SERIAL NOT NULL,
    "offerId" INTEGER NOT NULL,
    "side" "SellMoreSide" NOT NULL,
    "round" INTEGER NOT NULL,
    "priceMinor" INTEGER NOT NULL,
    "totalMinor" INTEGER NOT NULL,
    "note" TEXT,
    "actorUserId" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_more_offer_rounds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_orders" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "listingId" INTEGER NOT NULL,
    "offerId" INTEGER,
    "holdId" INTEGER NOT NULL,
    "sellerOrganisationId" INTEGER NOT NULL,
    "sellerSiteId" INTEGER NOT NULL,
    "buyerOrganisationId" INTEGER NOT NULL,
    "buyerSiteId" INTEGER NOT NULL,
    "buyerUserId" INTEGER NOT NULL,
    "snapshotGroupId" INTEGER,
    "snapshotClusterId" INTEGER,
    "snapshotTerritoryId" INTEGER,
    "status" "SellMoreOrderStatus" NOT NULL,
    "title" TEXT NOT NULL,
    "imageUrl" TEXT,
    "categoryKey" TEXT NOT NULL,
    "productId" INTEGER NOT NULL,
    "lotId" INTEGER NOT NULL,
    "batchNumber" TEXT NOT NULL,
    "batchKey" TEXT NOT NULL,
    "foodDateType" "FoodDateType" NOT NULL,
    "foodDate" DATE,
    "unitsPerCarton" INTEGER,
    "cartonsPerPallet" INTEGER,
    "netWeightKg" DECIMAL(10,3),
    "format" "SellMoreFormatKey" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "units" INTEGER NOT NULL,
    "unitPriceMinor" INTEGER NOT NULL,
    "goodsMinor" INTEGER NOT NULL,
    "taxRateBps" INTEGER NOT NULL,
    "taxMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "comparisonGoodsMinor" INTEGER,
    "commissionRule" JSONB NOT NULL,
    "sellerNameHidden" BOOLEAN NOT NULL DEFAULT false,
    "sellerDescription" TEXT,
    "deliveryMethod" "SellMoreDeliveryMethod" NOT NULL,
    "freightPaidBy" "SellMoreFreightPayer" NOT NULL,
    "resaleLimits" "SellMoreResaleLimit"[] DEFAULT ARRAY[]::"SellMoreResaleLimit"[],
    "resaleAcceptedAt" TIMESTAMPTZ(3),
    "note" TEXT,
    "sellerTimezone" TEXT NOT NULL,
    "buyerTimezone" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3),
    "agreedFor" DATE,
    "agreedFrom" TEXT,
    "agreedTo" TEXT,
    "confirmedAt" TIMESTAMPTZ(3),
    "invoicedAt" TIMESTAMPTZ(3),
    "invoiceNumber" TEXT,
    "invoiceTerms" TEXT,
    "invoiceDocumentId" INTEGER,
    "dispatchedAt" TIMESTAMPTZ(3),
    "carrier" TEXT,
    "tracking" TEXT,
    "deliveredAt" TIMESTAMPTZ(3),
    "autoConfirmAt" TIMESTAMPTZ(3),
    "autoConfirmStoppedAt" TIMESTAMPTZ(3),
    "autoConfirmed" BOOLEAN NOT NULL DEFAULT false,
    "completedAt" TIMESTAMPTZ(3),
    "closedAt" TIMESTAMPTZ(3),
    "closeReason" TEXT,
    "closedBySide" "SellMoreSide",
    "receivedByUserId" INTEGER,
    "acceptedUnits" INTEGER,
    "acceptedMinor" INTEGER,
    "notAcceptedUnits" INTEGER,
    "deliveryReason" "SellMoreDeliveryReason",
    "deliveryDetails" TEXT,
    "commissionMinor" INTEGER,
    "returnedUnits" INTEGER,
    "notReturned" JSONB,
    "returnsRecordedAt" TIMESTAMPTZ(3),
    "remindersSent" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sell_more_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_order_events" (
    "id" SERIAL NOT NULL,
    "orderId" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "fromStatus" "SellMoreOrderStatus",
    "toStatus" "SellMoreOrderStatus",
    "side" "SellMoreSide",
    "actorUserId" INTEGER,
    "data" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_more_order_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_threads" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "kind" "SellMoreThreadKind" NOT NULL,
    "listingId" INTEGER NOT NULL,
    "orderId" INTEGER,
    "sellerOrganisationId" INTEGER NOT NULL,
    "sellerSiteId" INTEGER NOT NULL,
    "buyerOrganisationId" INTEGER NOT NULL,
    "buyerSiteId" INTEGER NOT NULL,
    "lastMessageAt" TIMESTAMPTZ(3),
    "lastMessageSide" "SellMoreSide",
    "sellerReadAt" TIMESTAMPTZ(3),
    "buyerReadAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_more_threads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_messages" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "threadId" INTEGER NOT NULL,
    "side" "SellMoreSide" NOT NULL,
    "userId" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_more_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_saved_searches" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "siteId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "filters" JSONB NOT NULL,
    "alert" BOOLEAN NOT NULL DEFAULT false,
    "lastAlertAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sell_more_saved_searches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_saving_flags" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "listingId" INTEGER NOT NULL,
    "buyerOrganisationId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "note" TEXT,
    "status" "SellMoreFlagStatus" NOT NULL DEFAULT 'OPEN',
    "resolvedByUserId" INTEGER,
    "resolvedAt" TIMESTAMPTZ(3),
    "resolveReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_more_saving_flags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_charges" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "kind" "SellMoreChargeKind" NOT NULL,
    "status" "SellMoreChargeStatus" NOT NULL DEFAULT 'SCHEDULED',
    "orderId" INTEGER,
    "creditOfId" INTEGER,
    "month" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "taxRateBps" INTEGER NOT NULL,
    "taxMinor" INTEGER NOT NULL,
    "totalMinor" INTEGER NOT NULL,
    "creditedMinor" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "marketCode" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextTryAt" TIMESTAMPTZ(3),
    "lockedAt" TIMESTAMPTZ(3),
    "providerInvoiceId" TEXT,
    "invoiceUrl" TEXT,
    "statementKey" TEXT,
    "paidAt" TIMESTAMPTZ(3),
    "failedAt" TIMESTAMPTZ(3),
    "failureReason" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sell_more_charges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_charge_attempts" (
    "id" SERIAL NOT NULL,
    "chargeId" INTEGER NOT NULL,
    "attempt" INTEGER NOT NULL,
    "outcome" TEXT NOT NULL,
    "failureReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_more_charge_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_month_closes" (
    "id" SERIAL NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "month" TEXT NOT NULL,
    "salesMinor" INTEGER NOT NULL,
    "commissionMinor" INTEGER NOT NULL,
    "monthlyFeeMinor" INTEGER NOT NULL,
    "topUpMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_more_month_closes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_leftovers" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "listingId" INTEGER NOT NULL,
    "key" "SellMoreLeftoverKey" NOT NULL,
    "status" "SellMoreLeftoverStatus" NOT NULL DEFAULT 'PENDING',
    "units" INTEGER NOT NULL,
    "weightKg" DECIMAL(12,3),
    "disposal" "SellMoreDisposal",
    "note" TEXT,
    "newListingId" INTEGER,
    "saversListingId" INTEGER,
    "foodListingId" INTEGER,
    "unitsEach" INTEGER NOT NULL DEFAULT 1,
    "prefillToken" TEXT,
    "createdByUserId" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "doneAt" TIMESTAMPTZ(3),

    CONSTRAINT "sell_more_leftovers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_recalls" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "productId" INTEGER NOT NULL,
    "productName" TEXT NOT NULL,
    "batchNumber" TEXT NOT NULL,
    "batchKey" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "instructions" TEXT NOT NULL,
    "contactName" TEXT NOT NULL,
    "contactPhone" TEXT NOT NULL,
    "contactEmail" TEXT NOT NULL,
    "initiatedBy" TEXT NOT NULL,
    "siteIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "createdByUserId" INTEGER NOT NULL,
    "legalConfirmedAt" TIMESTAMPTZ(3) NOT NULL,
    "removedListings" INTEGER NOT NULL DEFAULT 0,
    "closedRequests" INTEGER NOT NULL DEFAULT 0,
    "cancelledOrders" INTEGER NOT NULL DEFAULT 0,
    "saversCheckedAt" TIMESTAMPTZ(3),
    "saversRecallId" TEXT,
    "saversError" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_more_recalls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_recall_recipients" (
    "id" SERIAL NOT NULL,
    "recallId" INTEGER NOT NULL,
    "orderId" INTEGER NOT NULL,
    "buyerOrganisationId" INTEGER NOT NULL,
    "buyerSiteId" INTEGER NOT NULL,
    "acknowledgedAt" TIMESTAMPTZ(3),
    "acknowledgedByUserId" INTEGER,
    "remindedAt" TIMESTAMPTZ(3),

    CONSTRAINT "sell_more_recall_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_recall_updates" (
    "id" SERIAL NOT NULL,
    "recallId" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "createdByUserId" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_more_recall_updates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_notices" (
    "id" SERIAL NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "siteId" INTEGER,
    "payload" JSONB NOT NULL,
    "status" "SellMoreNoticeStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "pushedAt" TIMESTAMPTZ(3),
    "emailedTo" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "nextTryAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMPTZ(3),

    CONSTRAINT "sell_more_notices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_more_idempotency_keys" (
    "id" SERIAL NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "bodyHash" TEXT NOT NULL,
    "result" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sell_more_idempotency_keys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_market_settings_marketId_effectiveFrom_key" ON "sell_more_market_settings"("marketId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "sell_more_org_terms_organisationId_effectiveFrom_idx" ON "sell_more_org_terms"("organisationId", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_profiles_organisationId_key" ON "sell_more_profiles"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_lots_publicId_key" ON "stock_lots"("publicId");

-- CreateIndex
CREATE INDEX "stock_lots_organisationId_batchKey_idx" ON "stock_lots"("organisationId", "batchKey");

-- CreateIndex
CREATE INDEX "stock_lots_siteId_createdAt_idx" ON "stock_lots"("siteId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "stock_lots_productId_siteId_batchKey_key" ON "stock_lots"("productId", "siteId", "batchKey");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_documents_publicId_key" ON "sell_more_documents"("publicId");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_documents_s3Key_key" ON "sell_more_documents"("s3Key");

-- CreateIndex
CREATE INDEX "sell_more_documents_lotId_idx" ON "sell_more_documents"("lotId");

-- CreateIndex
CREATE INDEX "sell_more_documents_orderId_idx" ON "sell_more_documents"("orderId");

-- CreateIndex
CREATE INDEX "sell_more_documents_organisationId_idx" ON "sell_more_documents"("organisationId");

-- CreateIndex
CREATE INDEX "sell_more_documents_createdAt_idx" ON "sell_more_documents"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_listings_publicId_key" ON "sell_more_listings"("publicId");

-- CreateIndex
CREATE INDEX "sell_more_listings_organisationId_status_idx" ON "sell_more_listings"("organisationId", "status");

-- CreateIndex
CREATE INDEX "sell_more_listings_siteId_status_idx" ON "sell_more_listings"("siteId", "status");

-- CreateIndex
CREATE INDEX "sell_more_listings_status_startsAt_idx" ON "sell_more_listings"("status", "startsAt");

-- CreateIndex
CREATE INDEX "sell_more_listings_status_endsAt_idx" ON "sell_more_listings"("status", "endsAt");

-- CreateIndex
CREATE INDEX "sell_more_listings_lotId_idx" ON "sell_more_listings"("lotId");

-- CreateIndex
CREATE INDEX "sell_more_listings_productId_batchNumber_idx" ON "sell_more_listings"("productId", "batchNumber");

-- CreateIndex
CREATE INDEX "sell_more_listings_sourceListingId_idx" ON "sell_more_listings"("sourceListingId");

-- CreateIndex
CREATE INDEX "sell_more_listings_rootListingId_idx" ON "sell_more_listings"("rootListingId");

-- CreateIndex
CREATE INDEX "sell_more_listings_location_gist_idx" ON "sell_more_listings" USING GIST ("location");

-- CreateIndex
CREATE INDEX "sell_more_listings_live_idx" ON "sell_more_listings"("marketCode", "publishedAt") WHERE (status = 'LIVE'::"SellMoreListingStatus");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_listing_formats_listingId_format_key" ON "sell_more_listing_formats"("listingId", "format");

-- CreateIndex
CREATE INDEX "sell_more_declarations_listingId_idx" ON "sell_more_declarations"("listingId");

-- CreateIndex
CREATE INDEX "sell_more_listing_events_listingId_createdAt_idx" ON "sell_more_listing_events"("listingId", "createdAt");

-- CreateIndex
CREATE INDEX "sell_more_stock_holds_listingId_status_idx" ON "sell_more_stock_holds"("listingId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_offers_publicId_key" ON "sell_more_offers"("publicId");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_offers_holdId_key" ON "sell_more_offers"("holdId");

-- CreateIndex
CREATE INDEX "sell_more_offers_sellerOrganisationId_status_expiresAt_idx" ON "sell_more_offers"("sellerOrganisationId", "status", "expiresAt");

-- CreateIndex
CREATE INDEX "sell_more_offers_buyerOrganisationId_status_expiresAt_idx" ON "sell_more_offers"("buyerOrganisationId", "status", "expiresAt");

-- CreateIndex
CREATE INDEX "sell_more_offers_listingId_status_idx" ON "sell_more_offers"("listingId", "status");

-- CreateIndex
CREATE INDEX "sell_more_offers_status_expiresAt_idx" ON "sell_more_offers"("status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_offers_one_open_idx" ON "sell_more_offers"("listingId", "buyerOrganisationId") WHERE (status = 'OPEN'::"SellMoreOfferStatus");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_offer_rounds_offerId_side_round_key" ON "sell_more_offer_rounds"("offerId", "side", "round");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_orders_publicId_key" ON "sell_more_orders"("publicId");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_orders_reference_key" ON "sell_more_orders"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_orders_offerId_key" ON "sell_more_orders"("offerId");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_orders_holdId_key" ON "sell_more_orders"("holdId");

-- CreateIndex
CREATE INDEX "sell_more_orders_sellerOrganisationId_status_createdAt_idx" ON "sell_more_orders"("sellerOrganisationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "sell_more_orders_buyerOrganisationId_status_createdAt_idx" ON "sell_more_orders"("buyerOrganisationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "sell_more_orders_sellerSiteId_status_idx" ON "sell_more_orders"("sellerSiteId", "status");

-- CreateIndex
CREATE INDEX "sell_more_orders_buyerSiteId_status_idx" ON "sell_more_orders"("buyerSiteId", "status");

-- CreateIndex
CREATE INDEX "sell_more_orders_listingId_idx" ON "sell_more_orders"("listingId");

-- CreateIndex
CREATE INDEX "sell_more_orders_status_expiresAt_idx" ON "sell_more_orders"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "sell_more_orders_status_autoConfirmAt_idx" ON "sell_more_orders"("status", "autoConfirmAt");

-- CreateIndex
CREATE INDEX "sell_more_orders_sellerOrganisationId_completedAt_idx" ON "sell_more_orders"("sellerOrganisationId", "completedAt");

-- CreateIndex
CREATE INDEX "sell_more_orders_buyerOrganisationId_completedAt_idx" ON "sell_more_orders"("buyerOrganisationId", "completedAt");

-- CreateIndex
CREATE INDEX "sell_more_orders_sellerOrganisationId_buyerOrganisationId_co_idx" ON "sell_more_orders"("sellerOrganisationId", "buyerOrganisationId", "completedAt");

-- CreateIndex
CREATE INDEX "sell_more_orders_completedAt_idx" ON "sell_more_orders"("completedAt");

-- CreateIndex
CREATE INDEX "sell_more_orders_sellerOrganisationId_productId_batchKey_idx" ON "sell_more_orders"("sellerOrganisationId", "productId", "batchKey");

-- CreateIndex
CREATE INDEX "sell_more_order_events_orderId_createdAt_idx" ON "sell_more_order_events"("orderId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_threads_publicId_key" ON "sell_more_threads"("publicId");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_threads_orderId_key" ON "sell_more_threads"("orderId");

-- CreateIndex
CREATE INDEX "sell_more_threads_sellerOrganisationId_lastMessageAt_idx" ON "sell_more_threads"("sellerOrganisationId", "lastMessageAt");

-- CreateIndex
CREATE INDEX "sell_more_threads_buyerOrganisationId_lastMessageAt_idx" ON "sell_more_threads"("buyerOrganisationId", "lastMessageAt");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_threads_one_per_buyer_idx" ON "sell_more_threads"("listingId", "buyerOrganisationId") WHERE (kind = 'LISTING'::"SellMoreThreadKind");

-- CreateIndex
CREATE INDEX "sell_more_threads_listingId_idx" ON "sell_more_threads"("listingId");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_messages_publicId_key" ON "sell_more_messages"("publicId");

-- CreateIndex
CREATE INDEX "sell_more_messages_threadId_id_idx" ON "sell_more_messages"("threadId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_saved_searches_publicId_key" ON "sell_more_saved_searches"("publicId");

-- CreateIndex
CREATE INDEX "sell_more_saved_searches_userId_organisationId_idx" ON "sell_more_saved_searches"("userId", "organisationId");

-- CreateIndex
CREATE INDEX "sell_more_saved_searches_alert_lastAlertAt_idx" ON "sell_more_saved_searches"("alert", "lastAlertAt");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_saving_flags_publicId_key" ON "sell_more_saving_flags"("publicId");

-- CreateIndex
CREATE INDEX "sell_more_saving_flags_status_createdAt_idx" ON "sell_more_saving_flags"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_saving_flags_listingId_buyerOrganisationId_key" ON "sell_more_saving_flags"("listingId", "buyerOrganisationId");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_charges_publicId_key" ON "sell_more_charges"("publicId");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_charges_dedupeKey_key" ON "sell_more_charges"("dedupeKey");

-- CreateIndex
CREATE INDEX "sell_more_charges_organisationId_month_idx" ON "sell_more_charges"("organisationId", "month");

-- CreateIndex
CREATE INDEX "sell_more_charges_organisationId_status_idx" ON "sell_more_charges"("organisationId", "status");

-- CreateIndex
CREATE INDEX "sell_more_charges_status_nextTryAt_idx" ON "sell_more_charges"("status", "nextTryAt");

-- CreateIndex
CREATE INDEX "sell_more_charges_providerInvoiceId_idx" ON "sell_more_charges"("providerInvoiceId");

-- CreateIndex
CREATE INDEX "sell_more_charges_statementKey_idx" ON "sell_more_charges"("statementKey");

-- CreateIndex
CREATE INDEX "sell_more_charge_attempts_chargeId_attempt_idx" ON "sell_more_charge_attempts"("chargeId", "attempt");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_month_closes_organisationId_month_key" ON "sell_more_month_closes"("organisationId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_leftovers_publicId_key" ON "sell_more_leftovers"("publicId");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_leftovers_saversListingId_key" ON "sell_more_leftovers"("saversListingId");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_leftovers_foodListingId_key" ON "sell_more_leftovers"("foodListingId");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_leftovers_prefillToken_key" ON "sell_more_leftovers"("prefillToken");

-- CreateIndex
CREATE INDEX "sell_more_leftovers_listingId_idx" ON "sell_more_leftovers"("listingId");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_recalls_publicId_key" ON "sell_more_recalls"("publicId");

-- CreateIndex
CREATE INDEX "sell_more_recalls_organisationId_createdAt_idx" ON "sell_more_recalls"("organisationId", "createdAt");

-- CreateIndex
CREATE INDEX "sell_more_recall_recipients_buyerOrganisationId_idx" ON "sell_more_recall_recipients"("buyerOrganisationId");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_recall_recipients_recallId_orderId_key" ON "sell_more_recall_recipients"("recallId", "orderId");

-- CreateIndex
CREATE INDEX "sell_more_recall_updates_recallId_idx" ON "sell_more_recall_updates"("recallId");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_notices_dedupeKey_key" ON "sell_more_notices"("dedupeKey");

-- CreateIndex
CREATE INDEX "sell_more_notices_status_nextTryAt_idx" ON "sell_more_notices"("status", "nextTryAt");

-- CreateIndex
CREATE INDEX "sell_more_notices_organisationId_createdAt_idx" ON "sell_more_notices"("organisationId", "createdAt");

-- CreateIndex
CREATE INDEX "sell_more_idempotency_keys_createdAt_idx" ON "sell_more_idempotency_keys"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "sell_more_idempotency_keys_organisationId_key_key" ON "sell_more_idempotency_keys"("organisationId", "key");

-- AddForeignKey
ALTER TABLE "sell_more_market_settings" ADD CONSTRAINT "sell_more_market_settings_marketId_fkey" FOREIGN KEY ("marketId") REFERENCES "markets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_profiles" ADD CONSTRAINT "sell_more_profiles_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_documents" ADD CONSTRAINT "sell_more_documents_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "stock_lots"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_documents" ADD CONSTRAINT "sell_more_documents_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "sell_more_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_listings" ADD CONSTRAINT "sell_more_listings_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_listings" ADD CONSTRAINT "sell_more_listings_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_listings" ADD CONSTRAINT "sell_more_listings_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_listings" ADD CONSTRAINT "sell_more_listings_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "stock_lots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_listing_formats" ADD CONSTRAINT "sell_more_listing_formats_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "sell_more_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_declarations" ADD CONSTRAINT "sell_more_declarations_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "sell_more_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_listing_events" ADD CONSTRAINT "sell_more_listing_events_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "sell_more_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_stock_holds" ADD CONSTRAINT "sell_more_stock_holds_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "sell_more_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_offers" ADD CONSTRAINT "sell_more_offers_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "sell_more_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_offers" ADD CONSTRAINT "sell_more_offers_sellerOrganisationId_fkey" FOREIGN KEY ("sellerOrganisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_offers" ADD CONSTRAINT "sell_more_offers_buyerOrganisationId_fkey" FOREIGN KEY ("buyerOrganisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_offers" ADD CONSTRAINT "sell_more_offers_buyerSiteId_fkey" FOREIGN KEY ("buyerSiteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_offers" ADD CONSTRAINT "sell_more_offers_holdId_fkey" FOREIGN KEY ("holdId") REFERENCES "sell_more_stock_holds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_offer_rounds" ADD CONSTRAINT "sell_more_offer_rounds_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "sell_more_offers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_orders" ADD CONSTRAINT "sell_more_orders_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "sell_more_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_orders" ADD CONSTRAINT "sell_more_orders_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "sell_more_offers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_orders" ADD CONSTRAINT "sell_more_orders_holdId_fkey" FOREIGN KEY ("holdId") REFERENCES "sell_more_stock_holds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_orders" ADD CONSTRAINT "sell_more_orders_sellerOrganisationId_fkey" FOREIGN KEY ("sellerOrganisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_orders" ADD CONSTRAINT "sell_more_orders_sellerSiteId_fkey" FOREIGN KEY ("sellerSiteId") REFERENCES "sites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_orders" ADD CONSTRAINT "sell_more_orders_buyerOrganisationId_fkey" FOREIGN KEY ("buyerOrganisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_orders" ADD CONSTRAINT "sell_more_orders_buyerSiteId_fkey" FOREIGN KEY ("buyerSiteId") REFERENCES "sites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_order_events" ADD CONSTRAINT "sell_more_order_events_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "sell_more_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_threads" ADD CONSTRAINT "sell_more_threads_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "sell_more_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_threads" ADD CONSTRAINT "sell_more_threads_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "sell_more_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_messages" ADD CONSTRAINT "sell_more_messages_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "sell_more_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_saving_flags" ADD CONSTRAINT "sell_more_saving_flags_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "sell_more_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_charges" ADD CONSTRAINT "sell_more_charges_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_charges" ADD CONSTRAINT "sell_more_charges_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "sell_more_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_charge_attempts" ADD CONSTRAINT "sell_more_charge_attempts_chargeId_fkey" FOREIGN KEY ("chargeId") REFERENCES "sell_more_charges"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_leftovers" ADD CONSTRAINT "sell_more_leftovers_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "sell_more_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_recall_recipients" ADD CONSTRAINT "sell_more_recall_recipients_recallId_fkey" FOREIGN KEY ("recallId") REFERENCES "sell_more_recalls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_recall_recipients" ADD CONSTRAINT "sell_more_recall_recipients_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "sell_more_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_more_recall_updates" ADD CONSTRAINT "sell_more_recall_updates_recallId_fkey" FOREIGN KEY ("recallId") REFERENCES "sell_more_recalls"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ─── What Prisma cannot express ──────────────────────────────────────────────

-- R-SM-INV-06: a lot never gives away more than it has.
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_balance_check" CHECK (
  "totalUnits" > 0 AND "listedUnits" >= 0 AND "soldUnits" >= 0 AND "movedOutUnits" >= 0 AND "pendingReturnUnits" >= 0
  AND "listedUnits" + "soldUnits" + "movedOutUnits" + "pendingReturnUnits" <= "totalUnits"
);
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_packaging_check" CHECK (
  ("unitsPerCarton" IS NULL OR "unitsPerCarton" > 0) AND ("cartonsPerPallet" IS NULL OR "cartonsPerPallet" > 0)
);

-- R-SM-LST-03: a listing never oversells.
ALTER TABLE "sell_more_listings" ADD CONSTRAINT "sell_more_listings_balance_check" CHECK (
  "totalUnits" > 0 AND "heldUnits" >= 0 AND "soldUnits" >= 0 AND "withdrawnUnits" >= 0
  AND "heldUnits" + "soldUnits" + "withdrawnUnits" <= "totalUnits"
);
ALTER TABLE "sell_more_listing_formats" ADD CONSTRAINT "sell_more_listing_formats_check" CHECK (
  "priceMinor" >= 0 AND "minQuantity" > 0 AND ("multipleOf" IS NULL OR "multipleOf" > 0)
);
ALTER TABLE "sell_more_stock_holds" ADD CONSTRAINT "sell_more_stock_holds_units_check" CHECK ("units" > 0);
ALTER TABLE "sell_more_orders" ADD CONSTRAINT "sell_more_orders_accepted_check" CHECK (
  "units" > 0 AND "goodsMinor" >= 0 AND ("acceptedUnits" IS NULL OR ("acceptedUnits" >= 0 AND "acceptedUnits" <= "units"))
);

-- R-SM-ORD-02: SM-1001, SM-1002, …
CREATE SEQUENCE "sell_more_order_reference_seq" START WITH 1001;

-- AU settings from the client's PDF (p36). Rates stay inactive until launch (fee_schedules.effectiveFrom is null).
INSERT INTO "sell_more_market_settings" ("marketId", "effectiveFrom", "reason", "minimumOrderMinor", "savingLimitPercent", "freeMonths",
  "answerHours", "maxRounds", "confirmBusinessDays", "holidays", "openRequestLimit", "termsVersion")
SELECT m."id", '2026-01-01T00:00:00Z', 'seed: AU launch values (PDF p36)', 25000, 70, 0, 24, 3, 5,
  ARRAY['2026-12-25','2026-12-28','2027-01-01','2027-01-26','2027-03-26','2027-03-29','2027-12-27','2027-12-28','2028-01-03','2028-01-26','2028-04-14','2028-04-17','2028-04-25','2028-12-25','2028-12-26'],
  20, 'DRAFT-2026-12'
FROM "markets" m WHERE m."code" = 'AU'
ON CONFLICT DO NOTHING;

-- R-SM-FEE-01: one source of fees. Existing Sell More agreements become organisation overrides, once.
INSERT INTO "org_fee_overrides" ("organisationId", "module", "feeType", "calc", "rateBps", "amountMinor", "effectiveFrom", "reason", "createdByUserId", "createdAt")
SELECT a."organisationId", 'SELL_MORE', f."feeType"::"FeeType", f."calc"::"FeeCalc",
  CASE f."feeType" WHEN 'COMMISSION' THEN a."commissionBps" END,
  CASE f."feeType" WHEN 'MONTHLY' THEN a."monthlyFeeMinor" WHEN 'ONBOARDING' THEN a."onboardingFeeMinor" END,
  a."effectiveFrom", a."reason", a."createdByUserId", a."createdAt"
FROM "sell_more_agreements" a
CROSS JOIN (VALUES ('COMMISSION', 'FLAT_BPS'), ('MONTHLY', 'FIXED'), ('ONBOARDING', 'FIXED')) AS f("feeType", "calc")
WHERE NOT EXISTS (
  SELECT 1 FROM "org_fee_overrides" o
  WHERE o."organisationId" = a."organisationId" AND o."module" = 'SELL_MORE' AND o."feeType" = f."feeType"::"FeeType" AND o."effectiveFrom" = a."effectiveFrom"
);
