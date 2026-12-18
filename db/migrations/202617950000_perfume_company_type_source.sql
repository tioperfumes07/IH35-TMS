-- PERFUME — who set a company's type (ROUND 181.1, 12-18-2026). An inferred type and an owner-set type looked the same in the database.
--
--   * perfume.contact_companies.vendor_type_source / customer_type_source — owner | app | inferred, nullable:
--       owner    = the owner chose it (the profile, Sort contacts, or POST /companies/correct-type)
--       app      = an app path wrote it (import, Excel upload, Google search, brand rule), or it was on file before this migration
--       inferred = a person or an agent worked it out from evidence; not confirmed by the owner
--       NULL     = no type on file, or a type whose source is not known
--   * Backfill: every row that already has a type is marked 'app'. No TYPE value is written, and updated_at is left alone on purpose:
--     it is the only record of which companies the 12-18 18:08Z batch wrote.
-- Idempotent. Guard: apps/backend/src/perfume/company-type-source.guard.test.ts. CC-1 band HH=00, claimed in #30985.

ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS vendor_type_source text;
ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS customer_type_source text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contact_companies_vendor_type_source_chk'
                   AND conrelid = 'perfume.contact_companies'::regclass) THEN
    ALTER TABLE perfume.contact_companies ADD CONSTRAINT contact_companies_vendor_type_source_chk
      CHECK (vendor_type_source IS NULL OR vendor_type_source IN ('owner', 'app', 'inferred'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contact_companies_customer_type_source_chk'
                   AND conrelid = 'perfume.contact_companies'::regclass) THEN
    ALTER TABLE perfume.contact_companies ADD CONSTRAINT contact_companies_customer_type_source_chk
      CHECK (customer_type_source IS NULL OR customer_type_source IN ('owner', 'app', 'inferred'));
  END IF;
END $$;

-- 0065 pattern, re-asserted: forced RLS, the app role's table grant covers the new columns. The research engine's blank-only trigger
-- does not name these columns, so the engine cannot write them.
ALTER TABLE perfume.contact_companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.contact_companies FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON perfume.contact_companies TO ih35_app;

UPDATE perfume.contact_companies SET vendor_type_source = 'app'
 WHERE nullif(btrim(vendor_type), '') IS NOT NULL AND vendor_type_source IS NULL;
UPDATE perfume.contact_companies SET customer_type_source = 'app'
 WHERE nullif(btrim(customer_type), '') IS NOT NULL AND customer_type_source IS NULL;
