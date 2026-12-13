-- S6: Savers internal API (sv1 consumers). Additive only.
-- CreateTable
CREATE TABLE "consumers" (
    "id" SERIAL NOT NULL,
    "consumerRef" TEXT NOT NULL,
    "displayName" TEXT,
    "providerCustomerId" TEXT,
    "noShowCount90d" INTEGER NOT NULL DEFAULT 0,
    "flaggedAt" TIMESTAMPTZ(3),
    "anonymisedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "consumers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "consumers_consumerRef_key" ON "consumers"("consumerRef");

