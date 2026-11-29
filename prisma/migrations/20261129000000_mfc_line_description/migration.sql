-- Make Food Count: the open "Other" field. What the food was, on describable
-- categories only (Overproduction "Other"); null everywhere else.
ALTER TABLE "food_record_lines" ADD COLUMN "description" VARCHAR(80);
