-- PERFUME — one business type per company, and never_offer (ROUND 182.1, 12-18-2026). The type was split across vendor_type and
-- customer_type, so a company we both buy from and sell to needed two values and ended up duplicated or mistyped.
--
--   * perfume.contact_companies.business_type — one value from a closed set of seven, or NULL (not known; never guessed).
--   * perfume.contact_companies.never_offer   — true for every brand except Perfumes Plus (owner 12-18: "we buy direct from brands, we
--     never offer them"; Perfumes Plus is his one exception).
--   * The value comes from vendor_type; from customer_type when there is no vendor_type. Where the two disagree the vendor side wins and
--     the company's history keeps the customer value.
--   * Old labels fold by the owner's 12-18 rulings: importer and plain vendor -> distributor; perfume retail, beauty & cosmetics supply,
--     online, persona fisica, informal wholesale, US-border shop -> wholesale; retail-distributor -> retailer_department_store.
--     A label he has not ruled on (Exporter, Liquor store ...) gives NULL.
--   * Who set it: vendor_type_source / customer_type_source (202617950000) of the column the value came from. No third source column.
--   * The old columns still take writes (import, correct-type, merge), so a trigger keeps business_type and never_offer in step.
-- vendor_type, customer_type and updated_at are not written. Idempotent. No row removed.
-- Guard: apps/backend/src/perfume/company-business-type.guard.test.ts. CC-3 band HH=09, claimed in #30987.

ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS business_type text;
ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS never_offer boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contact_companies_business_type_chk'
                   AND conrelid = 'perfume.contact_companies'::regclass) THEN
    ALTER TABLE perfume.contact_companies ADD CONSTRAINT contact_companies_business_type_chk
      CHECK (business_type IS NULL OR business_type IN ('brand', 'distributor', 'trader', 'duty_free', 'comercializadora', 'retailer_department_store', 'wholesale'));
  END IF;
END $$;

-- One old label -> one of the seven, or NULL.
CREATE OR REPLACE FUNCTION perfume.business_type_of_label(label text) RETURNS text
  LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE
      WHEN l IN ('brand', 'brand direct', 'brand-direct', 'manufacturer / brand') THEN 'brand'
      WHEN l IN ('distributor', 'us-distributor', 'distributor / exporter', 'niche & luxury distributor', 'importer', 'importer / wholesaler', 'vendor') THEN 'distributor'
      WHEN l = 'trader' THEN 'trader'
      WHEN l LIKE 'duty free%' THEN 'duty_free'
      WHEN l = 'comercializadora' THEN 'comercializadora'
      WHEN l IN ('retail-department store', 'retailer-department store', 'retail-distributor') THEN 'retailer_department_store'
      WHEN l IN ('wholesale', 'formal wholesale', 'informal wholesale', 'mex-informal wholesale', 'perfume wholesale', 'perfume retail',
                 'beauty & cosmetics supply', 'online', 'persona fisica', 'us-border shop') THEN 'wholesale'
    END FROM (SELECT lower(btrim(label)) AS l) x
  $$;

-- The vendor side first; the customer side only when there is no vendor type.
CREATE OR REPLACE FUNCTION perfume.business_type_of(vendor_type text, customer_type text) RETURNS text
  LANGUAGE sql IMMUTABLE AS $$
    SELECT perfume.business_type_of_label(coalesce(nullif(btrim(vendor_type), ''), nullif(btrim(customer_type), '')))
  $$;

CREATE OR REPLACE FUNCTION perfume.company_business_type_in_step() RETURNS trigger
  LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'INSERT' THEN
      NEW.business_type := coalesce(NEW.business_type, perfume.business_type_of(NEW.vendor_type, NEW.customer_type));
    ELSIF (NEW.vendor_type IS DISTINCT FROM OLD.vendor_type OR NEW.customer_type IS DISTINCT FROM OLD.customer_type)
          AND NEW.business_type IS NOT DISTINCT FROM OLD.business_type THEN
      NEW.business_type := perfume.business_type_of(NEW.vendor_type, NEW.customer_type);
    END IF;
    IF NEW.business_type = 'brand' AND NEW.name NOT ILIKE '%perfumes plus%' THEN
      NEW.never_offer := true;
    ELSIF TG_OP = 'UPDATE' THEN
      -- No longer a brand: the flag the brand rule set goes with it.
      IF OLD.business_type = 'brand' AND NEW.business_type IS DISTINCT FROM 'brand' AND NEW.never_offer IS NOT DISTINCT FROM OLD.never_offer THEN
        NEW.never_offer := false;
      END IF;
    END IF;
    RETURN NEW;
  END $$;

DROP TRIGGER IF EXISTS trg_company_business_type_in_step ON perfume.contact_companies;
CREATE TRIGGER trg_company_business_type_in_step
  BEFORE INSERT OR UPDATE OF vendor_type, customer_type, business_type, never_offer, name ON perfume.contact_companies
  FOR EACH ROW EXECUTE FUNCTION perfume.company_business_type_in_step();

-- 0065 pattern, re-asserted: forced RLS; the app role's table grant covers the new columns. The research engine's blank-only trigger
-- does not name them, so the engine cannot write them.
ALTER TABLE perfume.contact_companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.contact_companies FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON perfume.contact_companies TO ih35_app;

-- Backfill, one history row per company; a company whose two old types disagree gets one even when the vendor label maps to nothing.
WITH t AS (
  SELECT co.id, co.vendor_type, co.customer_type, perfume.business_type_of(co.vendor_type, co.customer_type) AS bt,
         nullif(btrim(co.vendor_type), '') IS NOT NULL AS from_vendor, co.vendor_type_source, co.customer_type_source,
         (nullif(btrim(co.vendor_type), '') IS NOT NULL AND nullif(btrim(co.customer_type), '') IS NOT NULL
          AND perfume.business_type_of_label(co.vendor_type) IS DISTINCT FROM perfume.business_type_of_label(co.customer_type)) AS disagree
    FROM perfume.contact_companies co
   WHERE co.business_type IS NULL
     AND NOT EXISTS (SELECT 1 FROM perfume.lead_events e WHERE e.entity = 'company' AND e.entity_id = co.id AND e.action = 'business_type_backfilled')),
u AS (
  UPDATE perfume.contact_companies co SET business_type = t.bt FROM t WHERE co.id = t.id AND t.bt IS NOT NULL RETURNING co.id)
INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail)
SELECT 'company', t.id, t.id, 'business_type_backfilled',
       jsonb_build_object('kind', 'business_type', 'value', t.bt, 'previous', NULL, 'from', CASE WHEN t.from_vendor THEN 'vendor_type' ELSE 'customer_type' END,
                          'source', CASE WHEN t.from_vendor THEN t.vendor_type_source ELSE t.customer_type_source END,
                          'vendor_type', t.vendor_type, 'customer_type', t.customer_type, 'disagree', t.disagree, 'via', 'ROUND 182.1')
  FROM t WHERE t.disagree OR t.id IN (SELECT id FROM u);

UPDATE perfume.contact_companies SET never_offer = true
 WHERE business_type = 'brand' AND name NOT ILIKE '%perfumes plus%' AND NOT never_offer;
