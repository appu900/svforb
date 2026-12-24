-- The business's own words when a product or listing uses category OTHER. Null everywhere else.
ALTER TABLE "products" ADD COLUMN "customCategory" TEXT;
ALTER TABLE "savers_listings" ADD COLUMN "customCategory" TEXT;
