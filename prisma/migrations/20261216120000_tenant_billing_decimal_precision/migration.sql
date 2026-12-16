BEGIN;

-- Keep DDL atomic and fail rather than waiting behind live traffic.
SET LOCAL lock_timeout = '5s';

-- Fixed-precision tenant billing cutover.
-- This migration intentionally aborts on unexpected financial records instead of rounding them.
DO $$
DECLARE
  invalid_count BIGINT;
BEGIN
  SELECT COUNT(*) INTO invalid_count
  FROM "TenantPayment"
  WHERE CASE
    WHEN "amount"::text IN ('NaN', 'Infinity', '-Infinity') THEN TRUE
    ELSE "amount" <= 0
      OR "amount" > 10000000
      OR ABS("amount"::numeric - ROUND("amount"::numeric, 2)) > 0.000001
  END;
  IF invalid_count > 0 THEN
    RAISE EXCEPTION 'TenantPayment contains % amount rows outside the approved PHP precision/range policy; aborting without conversion.', invalid_count;
  END IF;

  SELECT COUNT(*) INTO invalid_count
  FROM "TenantInvoice"
  WHERE CASE
    WHEN "amount"::text IN ('NaN', 'Infinity', '-Infinity') THEN TRUE
    ELSE "amount" <= 0
      OR "amount" > 10000000
      OR ABS("amount"::numeric - ROUND("amount"::numeric, 2)) > 0.000001
  END;
  IF invalid_count > 0 THEN
    RAISE EXCEPTION 'TenantInvoice contains % amount rows outside the approved PHP precision/range policy; aborting without conversion.', invalid_count;
  END IF;

  SELECT COUNT(*) INTO invalid_count
  FROM (
    SELECT "schoolId", "reference"
    FROM "TenantPayment"
    WHERE "reference" IS NOT NULL
    GROUP BY "schoolId", "reference"
    HAVING COUNT(*) > 1
  ) duplicate_references;
  IF invalid_count > 0 THEN
    RAISE EXCEPTION 'TenantPayment contains % duplicate school/reference groups; aborting before adding the unique index.', invalid_count;
  END IF;

  SELECT COUNT(*) INTO invalid_count
  FROM "TenantPayment"
  WHERE "reference" IS NOT NULL AND BTRIM("reference") = '';
  IF invalid_count > 0 THEN
    RAISE EXCEPTION 'TenantPayment contains % blank references; normalize them through an approved data fix before cutover.', invalid_count;
  END IF;
END $$;

ALTER TABLE "TenantPayment"
  ALTER COLUMN "amount" TYPE NUMERIC(12, 2)
  USING "amount"::numeric(12, 2);

ALTER TABLE "TenantInvoice"
  ALTER COLUMN "amount" TYPE NUMERIC(12, 2)
  USING "amount"::numeric(12, 2);

ALTER TABLE "TenantPayment"
  ADD CONSTRAINT "TenantPayment_amount_range_check"
  CHECK ("amount" > 0 AND "amount" <= 10000000);

ALTER TABLE "TenantInvoice"
  ADD CONSTRAINT "TenantInvoice_amount_range_check"
  CHECK ("amount" > 0 AND "amount" <= 10000000);

-- PostgreSQL permits multiple NULL references while enforcing uniqueness for
-- every supplied school-scoped reference. The API trims blank values to NULL.
CREATE UNIQUE INDEX "TenantPayment_schoolId_reference_key"
  ON "TenantPayment"("schoolId", "reference");

COMMIT;
