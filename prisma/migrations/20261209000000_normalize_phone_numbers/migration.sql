-- Data only: phone numbers saved with a 0 after the country code ("+610412228301")
-- can't be dialled. Rewrite them as "+61412228301". Only rows that start with "+",
-- then a country code that uses a trunk 0 (61 AU, 64 NZ, 44 UK, 91 IN), then 0 are
-- touched; local numbers such as "0412 228 301" and correct numbers are left alone.
-- New numbers are tidied on save (src/common/phone.ts), so this runs once.

UPDATE "users"
SET "phoneNumber" = '+' || regexp_replace(regexp_replace("phoneNumber", '\D', '', 'g'), '^(61|64|44|91)0+', '\1')
WHERE "phoneNumber" ~ '^\s*\+'
  AND regexp_replace("phoneNumber", '\D', '', 'g') ~ '^(61|64|44|91)0';

UPDATE "enterprise_enquiries"
SET "mobile" = '+' || regexp_replace(regexp_replace("mobile", '\D', '', 'g'), '^(61|64|44|91)0+', '\1')
WHERE "mobile" ~ '^\s*\+'
  AND regexp_replace("mobile", '\D', '', 'g') ~ '^(61|64|44|91)0';

UPDATE "sites"
SET "contactMobile" = '+' || regexp_replace(regexp_replace("contactMobile", '\D', '', 'g'), '^(61|64|44|91)0+', '\1')
WHERE "contactMobile" ~ '^\s*\+'
  AND regexp_replace("contactMobile", '\D', '', 'g') ~ '^(61|64|44|91)0';

UPDATE "enterprise_profiles"
SET "primaryContactPhone" = '+' || regexp_replace(regexp_replace("primaryContactPhone", '\D', '', 'g'), '^(61|64|44|91)0+', '\1')
WHERE "primaryContactPhone" ~ '^\s*\+'
  AND regexp_replace("primaryContactPhone", '\D', '', 'g') ~ '^(61|64|44|91)0';

UPDATE "enterprise_invitations"
SET "mobile" = '+' || regexp_replace(regexp_replace("mobile", '\D', '', 'g'), '^(61|64|44|91)0+', '\1')
WHERE "mobile" ~ '^\s*\+'
  AND regexp_replace("mobile", '\D', '', 'g') ~ '^(61|64|44|91)0';

UPDATE "consolidated_schedules"
SET "contactPhone" = '+' || regexp_replace(regexp_replace("contactPhone", '\D', '', 'g'), '^(61|64|44|91)0+', '\1')
WHERE "contactPhone" ~ '^\s*\+'
  AND regexp_replace("contactPhone", '\D', '', 'g') ~ '^(61|64|44|91)0';

UPDATE "consolidated_collections"
SET "contactPhone" = '+' || regexp_replace(regexp_replace("contactPhone", '\D', '', 'g'), '^(61|64|44|91)0+', '\1')
WHERE "contactPhone" ~ '^\s*\+'
  AND regexp_replace("contactPhone", '\D', '', 'g') ~ '^(61|64|44|91)0';
