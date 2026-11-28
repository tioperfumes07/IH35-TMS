-- PERFUME — a company merge keeps every phone (owner 2026-11-28 16:47 CT: "when merging contacts, a and b, you keep all telephone
-- numbers right? all the data, you do not replace, you merge").
--
-- perfume.contact_companies holds ONE main phone. When two companies merge and both have a different main line, the second line
-- had nowhere to go on the company that stays (it survived only on the archived location). other_phones holds every other company
-- line; the merge appends to it (distinct by the last 10 digits) and the profile shows them all. No money, no new table; the column
-- rides the table's existing RLS policies and grants.
-- Backfill — the 366 locations already merged before this rule (owner: "all the data, you do not replace, you merge"):
--   * the company that stays gets each location's phone that differs from its own (measured on prod: 11 companies, 13 phones);
--   * its lists take the union of its locations' lists (categories, brands, review tags, relationships, business types);
--   * it is approved when a location was approved; a location's notes not already in its notes are appended with the location's name.

BEGIN;

ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS other_phones text[] NOT NULL DEFAULT '{}'::text[];

WITH loc AS (
  SELECT DISTINCT ON (d.merged_into_id, right(regexp_replace(d.phone, '\D', '', 'g'), 10)) d.merged_into_id AS keep_id, d.phone
    FROM perfume.contact_companies d
   WHERE d.merged_into_id IS NOT NULL AND length(regexp_replace(coalesce(d.phone, ''), '\D', '', 'g')) >= 7
   ORDER BY d.merged_into_id, right(regexp_replace(d.phone, '\D', '', 'g'), 10), d.merged_at
), add AS (
  SELECT k.id, array_agg(l.phone ORDER BY l.phone) AS phones
    FROM loc l JOIN perfume.contact_companies k ON k.id = l.keep_id
   WHERE right(regexp_replace(l.phone, '\D', '', 'g'), 10) <> right(regexp_replace(coalesce(k.phone, ''), '\D', '', 'g'), 10)
     AND NOT EXISTS (SELECT 1 FROM unnest(k.other_phones) o
                      WHERE right(regexp_replace(o, '\D', '', 'g'), 10) = right(regexp_replace(l.phone, '\D', '', 'g'), 10))
   GROUP BY k.id
)
UPDATE perfume.contact_companies k SET other_phones = k.other_phones || add.phones FROM add WHERE k.id = add.id;

WITH l AS (
  SELECT d.merged_into_id AS keep_id,
         array_agg(DISTINCT c) FILTER (WHERE c IS NOT NULL) AS cats
    FROM perfume.contact_companies d LEFT JOIN LATERAL unnest(d.categories) c ON true
   WHERE d.merged_into_id IS NOT NULL GROUP BY 1
)
UPDATE perfume.contact_companies k SET categories = ARRAY(SELECT DISTINCT x FROM unnest(coalesce(k.categories, '{}') || l.cats) x ORDER BY 1)
  FROM l WHERE k.id = l.keep_id AND l.cats IS NOT NULL AND NOT (l.cats <@ coalesce(k.categories, '{}'));

WITH l AS (
  SELECT d.merged_into_id AS keep_id, array_agg(DISTINCT b) FILTER (WHERE b IS NOT NULL) AS v
    FROM perfume.contact_companies d LEFT JOIN LATERAL unnest(d.brands) b ON true
   WHERE d.merged_into_id IS NOT NULL GROUP BY 1
)
UPDATE perfume.contact_companies k SET brands = ARRAY(SELECT DISTINCT x FROM unnest(coalesce(k.brands, '{}') || l.v) x ORDER BY 1)
  FROM l WHERE k.id = l.keep_id AND l.v IS NOT NULL AND NOT (l.v <@ coalesce(k.brands, '{}'));

WITH l AS (
  SELECT d.merged_into_id AS keep_id, array_agg(DISTINCT t) FILTER (WHERE t IS NOT NULL) AS v
    FROM perfume.contact_companies d LEFT JOIN LATERAL unnest(d.review_tags) t ON true
   WHERE d.merged_into_id IS NOT NULL GROUP BY 1
)
UPDATE perfume.contact_companies k SET review_tags = ARRAY(SELECT DISTINCT x FROM unnest(coalesce(k.review_tags, '{}') || l.v) x ORDER BY 1)
  FROM l WHERE k.id = l.keep_id AND l.v IS NOT NULL AND NOT (l.v <@ coalesce(k.review_tags, '{}'));

-- Relationships / business types keep their order (the first is main_category / segment, kept in step by trigger): append only.
WITH l AS (
  SELECT d.merged_into_id AS keep_id, array_agg(DISTINCT r) FILTER (WHERE r IS NOT NULL) AS rel
    FROM perfume.contact_companies d LEFT JOIN LATERAL unnest(d.relationships) r ON true
   WHERE d.merged_into_id IS NOT NULL GROUP BY 1
)
UPDATE perfume.contact_companies k
   SET relationships = coalesce(k.relationships, '{}') || ARRAY(SELECT y FROM unnest(l.rel) y WHERE NOT (y = ANY(coalesce(k.relationships, '{}'))) ORDER BY 1)
  FROM l WHERE k.id = l.keep_id AND l.rel IS NOT NULL AND NOT (l.rel <@ coalesce(k.relationships, '{}'));

WITH l AS (
  SELECT d.merged_into_id AS keep_id, array_agg(DISTINCT b) FILTER (WHERE b IS NOT NULL) AS bt
    FROM perfume.contact_companies d LEFT JOIN LATERAL unnest(d.business_types) b ON true
   WHERE d.merged_into_id IS NOT NULL GROUP BY 1
)
UPDATE perfume.contact_companies k
   SET business_types = coalesce(k.business_types, '{}') || ARRAY(SELECT y FROM unnest(l.bt) y WHERE NOT (y = ANY(coalesce(k.business_types, '{}'))) ORDER BY 1)
  FROM l WHERE k.id = l.keep_id AND l.bt IS NOT NULL AND NOT (l.bt <@ coalesce(k.business_types, '{}'));

WITH u AS (
  UPDATE perfume.contact_companies k
     SET approved_at = a.at, approved_by = a.by
    FROM (SELECT DISTINCT ON (merged_into_id) merged_into_id AS keep_id, approved_at AS at, approved_by AS by
            FROM perfume.contact_companies WHERE merged_into_id IS NOT NULL AND approved_at IS NOT NULL
           ORDER BY merged_into_id, approved_at) a
   WHERE k.id = a.keep_id AND k.approved_at IS NULL AND k.archived_at IS NULL
  RETURNING k.id, k.role
)
INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail)
SELECT 'company', u.id, u.id, 'approved', jsonb_build_object('role', u.role, 'how', 'a merged location was approved (migration 202617350100)') FROM u;

WITH n AS (
  SELECT d.merged_into_id AS keep_id, string_agg('— Merged from ' || d.name || E':\n' || btrim(d.notes), E'\n' ORDER BY d.merged_at) AS txt
    FROM perfume.contact_companies d JOIN perfume.contact_companies k ON k.id = d.merged_into_id
   WHERE coalesce(btrim(d.notes), '') <> '' AND position(btrim(d.notes) IN coalesce(k.notes, '')) = 0
   GROUP BY 1
)
UPDATE perfume.contact_companies k SET notes = concat_ws(E'\n', nullif(btrim(k.notes), ''), n.txt) FROM n WHERE k.id = n.keep_id;

COMMIT;
