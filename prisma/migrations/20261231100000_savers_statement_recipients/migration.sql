-- S13 follow-up: addresses a statement was already emailed to (a retry after a partial failure skips them).
-- Additive: one defaulted column on a Savers table.
ALTER TABLE "savers_statements" ADD COLUMN "emailedTo" TEXT[] DEFAULT ARRAY[]::TEXT[];
