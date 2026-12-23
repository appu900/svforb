-- Per-item use-by for consolidated (shared) collections: each master item keeps the date of
-- the site it came from. Null for ordinary listings, which use the listing's bestBefore.
ALTER TABLE "food_items" ADD COLUMN "bestBefore" TIMESTAMP(3);
