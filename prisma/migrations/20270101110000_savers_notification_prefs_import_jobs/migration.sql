-- CreateEnum
CREATE TYPE "ProductImportStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "business_notification_preferences" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "business_notification_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_import_jobs" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "siteId" INTEGER,
    "idempotencyKey" TEXT NOT NULL,
    "requestHash" TEXT,
    "status" "ProductImportStatus" NOT NULL DEFAULT 'QUEUED',
    "rowsTotal" INTEGER NOT NULL DEFAULT 0,
    "rowsOk" INTEGER NOT NULL DEFAULT 0,
    "rowsFailed" INTEGER NOT NULL DEFAULT 0,
    "errors" JSONB NOT NULL DEFAULT '[]',
    "csv" TEXT,
    "rowsDone" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMPTZ(3),
    "finishedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "product_import_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "business_notification_preferences_userId_type_key" ON "business_notification_preferences"("userId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "product_import_jobs_publicId_key" ON "product_import_jobs"("publicId");

-- CreateIndex
CREATE INDEX "product_import_jobs_status_createdAt_idx" ON "product_import_jobs"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "product_import_jobs_organisationId_idempotencyKey_key" ON "product_import_jobs"("organisationId", "idempotencyKey");

