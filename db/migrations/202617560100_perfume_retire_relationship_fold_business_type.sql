-- 202617560100 — PERFUME: Relationship retired, Business type folded into Customer type (owner 2026-11-29 18:59 CT: "Yes remove i already
-- told what I wanted I follow recommendations"; LEAD recommendation 16:33 CT: Relationship duplicates the customer / vendor role, Business
-- type duplicates Customer type). Repo doc: docs/perfume/11-29-2026-PENDING-REGISTER.md.
-- Measured on prod before: Business type on 1,013 companies (all role customer / both); Relationship on 2,558 (Potential customer 1,802 /
-- Customer 145 / Supplier / Brand 488 = what the role already says; International contact 75, Other business contact 40 and 5 "Phone: …"
-- notes = information the role does not hold).
--   1. Customer type ← Business type, only where Customer type is empty, through the English Customer-type value:
--        Beauty supply / cosmetics, cosmeticos → Beauty & cosmetics supply · Perfume (retail/brand), perfumerias, perfumes → Perfume retail ·
--        Perfume wholesale → Wholesale. One history row (perfume.lead_events, action 'details_edited') per company.
--   2. Relationship values the role does not say (International contact, Other business contact, Phone: …, and Supplier / Brand on a
--      customer-only company) → Review tags (catalog values added), one history row per company.
--   3. Every Relationship (kind category) and Business type (kind segment) catalog value archived — no screen offers them.
--   The columns main_category / relationships / segment / business_types are NOT dropped: they stay as the record of what was there.
-- Measured on prod right before (read-only): 505 companies get a Customer type; 470 already had one (kept — the Business type stays in
-- its column); 122 Relationship notes → Review tags; 15 catalog values archived (6 Relationship, 9 Business type).
BEGIN;

-- 1. Customer type from Business type
WITH m(seg, ct) AS (VALUES ('Beauty supply / cosmetics', 'Beauty & cosmetics supply'), ('cosmeticos', 'Beauty & cosmetics supply'),
                           ('Perfume (retail/brand)', 'Perfume retail'), ('perfumerias', 'Perfume retail'), ('perfumes', 'Perfume retail'),
                           ('Perfume wholesale', 'Wholesale')),
f AS (
  UPDATE perfume.contact_companies co SET customer_type = m.ct, updated_at = now()
    FROM m WHERE co.segment = m.seg AND co.customer_type IS NULL AND co.archived_at IS NULL
  RETURNING co.id, m.seg, m.ct)
INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail)
SELECT 'company', f.id, f.id, 'details_edited',
       jsonb_build_object('customer_type', jsonb_build_object('from', NULL, 'to', f.ct), 'via', 'Business type folded into Customer type (owner 2026-11-29 18:59 CT)', 'business_type', f.seg)
  FROM f;

-- 2. Relationship notes the role does not hold → Review tags
INSERT INTO perfume.catalog_values (kind, value, sort)
SELECT DISTINCT 'review_tag', co.main_category, 900
  FROM perfume.contact_companies co
 WHERE co.archived_at IS NULL
   AND (co.main_category IN ('International contact', 'Other business contact') OR co.main_category LIKE 'Phone:%'
        OR (co.main_category = 'Supplier / Brand' AND co.role = 'customer'))
   AND NOT EXISTS (SELECT 1 FROM perfume.catalog_values v WHERE v.kind = 'review_tag' AND lower(btrim(v.value)) = lower(btrim(co.main_category)) AND v.archived_at IS NULL);
WITH t AS (
  UPDATE perfume.contact_companies co SET review_tags = coalesce(co.review_tags, '{}'::text[]) || co.main_category, updated_at = now()
   WHERE co.archived_at IS NULL
     AND (co.main_category IN ('International contact', 'Other business contact') OR co.main_category LIKE 'Phone:%'
          OR (co.main_category = 'Supplier / Brand' AND co.role = 'customer'))
     AND NOT (co.main_category = ANY(coalesce(co.review_tags, '{}'::text[])))
  RETURNING co.id, co.main_category)
INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail)
SELECT 'company', t.id, t.id, 'details_edited',
       jsonb_build_object('review_tags', jsonb_build_object('added', t.main_category), 'via', 'Relationship retired — kept as a review tag (owner 2026-11-29 18:59 CT)')
  FROM t;

-- 3. The two lists are no longer offered
UPDATE perfume.catalog_values SET archived_at = now(), updated_at = now() WHERE kind IN ('category', 'segment') AND archived_at IS NULL;

COMMIT;
