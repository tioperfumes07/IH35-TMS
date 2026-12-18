-- Local proof of migration 202617950900 on a scratch database: BUSINESS_TYPE_PROOF_DATABASE=<local db>. Everything is rolled back.
BEGIN;
CREATE SCHEMA IF NOT EXISTS perfume;
DROP TABLE IF EXISTS perfume.contact_companies, perfume.lead_events CASCADE;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ih35_app') THEN CREATE ROLE ih35_app; END IF; END $$;
CREATE TABLE perfume.contact_companies (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, role text, vendor_type text, customer_type text,
  vendor_type_source text, customer_type_source text, updated_at timestamptz NOT NULL DEFAULT '2026-01-01', archived_at timestamptz);
CREATE TABLE perfume.lead_events (entity text, entity_id uuid, company_id uuid, action text, detail jsonb, created_at timestamptz DEFAULT now());
INSERT INTO perfume.contact_companies (name, role, vendor_type, customer_type, vendor_type_source, customer_type_source) VALUES
  ('a both', 'both', 'Distributor', 'Wholesale', 'owner', 'app'), ('b vendor', 'vendor', 'Brand direct', NULL, 'app', NULL),
  ('Perfumes Plus Test', 'both', 'Brand direct', NULL, 'owner', NULL), ('d customer', 'customer', NULL, 'Importer', NULL, 'inferred'),
  ('e blank', 'customer', NULL, NULL, NULL, NULL), ('f unruled', 'both', 'Exporter', 'Trader', 'app', 'app'), ('g same', 'both', 'Trader', 'trader', 'app', 'app'),
  ('h shop', 'customer', ' ', 'Retail-distributor', NULL, 'app');
CREATE TEMP TABLE before AS SELECT * FROM perfume.contact_companies;
\ir ../../../../db/migrations/202617950900_perfume_company_business_type.sql
\ir ../../../../db/migrations/202617950900_perfume_company_business_type.sql
DO $$
DECLARE got text;
BEGIN
  SELECT string_agg(left(name, 1) || '=' || coalesce(business_type, '-') || CASE WHEN never_offer THEN '!' ELSE '' END, ' ' ORDER BY lower(name)) INTO got FROM perfume.contact_companies;
  IF got <> 'a=distributor b=brand! d=distributor e=- f=- g=trader h=retailer_department_store P=brand' THEN RAISE EXCEPTION 'PROOF FAILED backfill: %', got; END IF;
  IF EXISTS (SELECT 1 FROM perfume.contact_companies n JOIN before b USING (id)
              WHERE (n.vendor_type, n.customer_type, n.vendor_type_source, n.customer_type_source, n.updated_at) IS DISTINCT FROM (b.vendor_type, b.customer_type, b.vendor_type_source, b.customer_type_source, b.updated_at))
    THEN RAISE EXCEPTION 'PROOF FAILED an old column moved'; END IF;
  SELECT string_agg(left(c.name, 1) || ':' || (e.detail ->> 'disagree') || ':' || (e.detail ->> 'from') || ':' || coalesce(e.detail ->> 'customer_type', ''), ' ' ORDER BY lower(c.name)) INTO got
    FROM perfume.lead_events e JOIN perfume.contact_companies c ON c.id = e.entity_id AND c.id = e.company_id;
  IF got <> 'a:true:vendor_type:Wholesale b:false:vendor_type: d:false:customer_type:Importer f:true:vendor_type:Trader g:false:vendor_type:trader h:false:customer_type:Retail-distributor P:false:vendor_type:'
    THEN RAISE EXCEPTION 'PROOF FAILED events: %', got; END IF;
  BEGIN
    UPDATE perfume.contact_companies SET business_type = 'exporter' WHERE name = 'e blank';
    RAISE EXCEPTION 'PROOF FAILED an unknown value was accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  -- Later writes to the old columns keep the new ones in step, and a brand cannot be unflagged.
  UPDATE perfume.contact_companies SET vendor_type = 'Brand direct' WHERE name = 'a both';
  UPDATE perfume.contact_companies SET never_offer = false WHERE name = 'b vendor';
  INSERT INTO perfume.contact_companies (name, vendor_type) VALUES ('i new', 'Brand direct');
  IF (SELECT count(*) FROM perfume.contact_companies WHERE business_type = 'brand' AND never_offer) <> 3 THEN RAISE EXCEPTION 'PROOF FAILED in step: brand'; END IF;
  UPDATE perfume.contact_companies SET vendor_type = 'Distributor' WHERE name = 'a both';
  IF NOT EXISTS (SELECT 1 FROM perfume.contact_companies WHERE name = 'a both' AND business_type = 'distributor' AND NOT never_offer) THEN RAISE EXCEPTION 'PROOF FAILED in step: back'; END IF;
END $$;
SELECT 'BUSINESS TYPE PROOF OK';
ROLLBACK;
