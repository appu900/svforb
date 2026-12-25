-- SM0: Sell More groundwork. Additive only.
ALTER TYPE "AuditArea" ADD VALUE IF NOT EXISTS 'SELL_MORE';

-- State of the site ("VIC"), used by Sell More buyer regions and food registrations. Filled on creation and by
-- scripts/backfill-site-market.ts; null = not known.
ALTER TABLE "sites" ADD COLUMN "state" TEXT;
