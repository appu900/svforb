-- S13 (R-PAY-07, CONTRACT B.11): monthly Savers statements. Additive only: one new table, no foreign keys to existing
-- tables, nothing existing is changed.
-- CreateTable
CREATE TABLE "savers_statements" (
    "id" SERIAL NOT NULL,
    "publicId" TEXT NOT NULL,
    "organisationId" INTEGER NOT NULL,
    "period" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "totalsJson" JSONB NOT NULL,
    "rowsJson" JSONB NOT NULL,
    "csvKey" TEXT,
    "emailedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "savers_statements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "savers_statements_publicId_key" ON "savers_statements"("publicId");

-- CreateIndex
CREATE INDEX "savers_statements_organisationId_period_idx" ON "savers_statements"("organisationId", "period");

-- CreateIndex
CREATE INDEX "savers_statements_emailedAt_createdAt_idx" ON "savers_statements"("emailedAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "savers_statements_organisationId_period_currency_key" ON "savers_statements"("organisationId", "period", "currency");

