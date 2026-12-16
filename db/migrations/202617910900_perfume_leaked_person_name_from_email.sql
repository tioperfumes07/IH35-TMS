-- PERFUME — leaked person name resolver (ROUND 178.3). A leaked person row (a person of a company with a leaked / shared-list origin)
-- with an email and NO name gets a name read from the email's local part ONLY when every rule holds; otherwise it stays nameless.
-- Never invented, never read from a message body, and contact_companies is not written here at all (no UPDATE of it below).
--
--   * perfume.person_name_from_email(email, company_name, company_domain) -> {"name": ..., "why": null} or {"name": null, "why": ...}:
--       (a) the local part splits on . _ - into 2+ tokens, every one purely alphabetic and 2+ letters long          ("shape")
--       (b) no token in the department stoplist (dir, gerencia, contabilidad, ventas, pro, ...)                       ("stoplist")
--       (c) no token equals or is contained in the company name or a label of the email / company domain             ("company")
--       (d) the result is not the company name                                                                          ("company")
--     The SQL copy of personNameFromEmail() in apps/backend/src/perfume/person-name-from-email.rules.ts; the guard
--     scripts/verify-person-name-not-department.mjs keeps the stoplists equal.
--   * one pass: live leaked people with an email and a blank name -> name := the derived name, one lead_events row each
--     (person_name_from_email). Fill blank only: a person with any name is not read. Nothing is removed.
-- Idempotent: a second run finds no blank name it can fill. CC-3 band HH=09, claimed in #30914.

CREATE OR REPLACE FUNCTION perfume.person_name_from_email(p_email text, p_company text, p_company_domain text) RETURNS jsonb
  LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
  DECLARE
    stoplist text[] := ARRAY['dir', 'direccion', 'gerencia', 'gerente', 'contabilidad', 'conta', 'ventas', 'sales', 'compras', 'purchasing',
      'admin', 'administracion', 'info', 'contact', 'contacto', 'atencion', 'office', 'oficina', 'finance', 'facturacion', 'billing', 'hr', 'rrhh',
      'export', 'import', 'logistics', 'logistica', 'ops', 'operations', 'marketing', 'pro', 'team', 'store', 'shop', 'wholesale', 'mayoreo',
      'service', 'servicio', 'support', 'soporte', 'orders', 'pedidos'];
    suffix_labels text[] := ARRAY['com', 'net', 'org', 'co', 'mx', 'us', 'uk', 'es', 'ca', 'br', 'ar', 'biz', 'info', 'edu', 'gob', 'gov', 'io'];
    local text; toks text[]; labels text[]; co text; nm text;
  BEGIN
    IF p_email IS NULL OR position('@' IN p_email) <= 1 THEN RETURN jsonb_build_object('name', NULL, 'why', 'shape'); END IF;
    local := lower(split_part(p_email, '@', 1));
    toks := ARRAY(SELECT t FROM regexp_split_to_table(local, '[._-]') WITH ORDINALITY AS x(t, i) WHERE t <> '' ORDER BY i);
    IF cardinality(toks) < 2 OR EXISTS (SELECT 1 FROM unnest(toks) t WHERE t !~ '^[a-z]{2,}$') THEN
      RETURN jsonb_build_object('name', NULL, 'why', 'shape');
    END IF;
    IF toks && stoplist THEN RETURN jsonb_build_object('name', NULL, 'why', 'stoplist'); END IF;
    co := regexp_replace(lower(translate(coalesce(p_company, ''),
            'ÁÀÂÄÃÅáàâäãåÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÖÕóòôöõÚÙÛÜúùûüÑñÇçÝýÿ', 'AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuNnCcYyy')), '[^a-z0-9]+', '', 'g');
    labels := ARRAY(
      SELECT regexp_replace(l, '[^a-z0-9]+', '', 'g')
        FROM unnest(ARRAY[split_part(p_email, '@', 2),
                          split_part(regexp_replace(regexp_replace(lower(coalesce(p_company_domain, '')), '^[a-z]+://', ''), '^www\.', ''), '/', 1)]) d,
             regexp_split_to_table(lower(d), '\.') l
       WHERE l <> '' AND l <> ALL (suffix_labels));
    IF EXISTS (SELECT 1 FROM unnest(toks) t
                WHERE (co <> '' AND position(t IN co) > 0) OR EXISTS (SELECT 1 FROM unnest(labels) l WHERE l <> '' AND position(t IN l) > 0)) THEN
      RETURN jsonb_build_object('name', NULL, 'why', 'company');
    END IF;
    nm := array_to_string(ARRAY(SELECT upper(left(t, 1)) || substr(t, 2) FROM unnest(toks) WITH ORDINALITY AS x(t, i) ORDER BY i), ' ');
    IF co <> '' AND regexp_replace(lower(nm), '[^a-z0-9]+', '', 'g') = co THEN RETURN jsonb_build_object('name', NULL, 'why', 'company'); END IF;
    RETURN jsonb_build_object('name', nm, 'why', NULL);
  END $$;

DO $$
DECLARE
  n_rows int; n_named int; n_nameless int; n_written int; n_stop int; n_company int; n_shape int; n_no_email int;
BEGIN
  -- The leaked rows as the Leaked view counts them: people of unmerged companies with a leaked / shared-list origin.
  CREATE TEMP TABLE r1783 ON COMMIT DROP AS
    SELECT p.id, p.email, p.name, (p.archived_at IS NULL AND co.archived_at IS NULL) AS live,
           CASE WHEN coalesce(btrim(p.name), '') = '' AND p.email IS NOT NULL
                THEN perfume.person_name_from_email(p.email, co.name, co.domain) END AS r
      FROM perfume.contact_people p
      JOIN perfume.contact_companies co ON co.id = p.company_id AND co.merged_into_id IS NULL
     WHERE EXISTS (SELECT 1 FROM perfume.contact_origins o
                    WHERE o.company_id = co.id AND (o.person_id IS NULL OR o.person_id = p.id)
                      AND o.source_kind IN ('Leaked email', 'Shared list (Kumar)'));
  SELECT count(*), count(*) FILTER (WHERE coalesce(btrim(name), '') <> ''), count(*) FILTER (WHERE coalesce(btrim(name), '') = '')
    INTO n_rows, n_named, n_nameless FROM r1783;

  WITH w AS (
    UPDATE perfume.contact_people p SET name = r.r ->> 'name', updated_at = now()
      FROM r1783 r
     WHERE p.id = r.id AND r.live AND r.r ->> 'name' IS NOT NULL AND coalesce(btrim(p.name), '') = ''
    RETURNING p.id, p.company_id, p.email, p.name)
  , e AS (
    INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail, created_by, created_at)
    SELECT 'person', w.id, w.company_id, 'person_name_from_email',
           jsonb_build_object('field', 'name', 'to', w.name, 'was', NULL, 'from', 'email local part', 'round', '178.3'), NULL, clock_timestamp()
      FROM w RETURNING 1)
  SELECT count(*) INTO n_written FROM e;

  SELECT count(*) FILTER (WHERE r ->> 'why' = 'stoplist'), count(*) FILTER (WHERE r ->> 'why' = 'company'),
         count(*) FILTER (WHERE r ->> 'why' = 'shape'), count(*) FILTER (WHERE coalesce(btrim(name), '') = '' AND email IS NULL)
    INTO n_stop, n_company, n_shape, n_no_email FROM r1783;
  RAISE NOTICE 'ROUND 178.3: leaked rows %, with a name % -> %, written %, rejected_by_stoplist %, rejected_company %, shape %, no email %, still nameless % of %',
    n_rows, n_named, n_named + n_written, n_written, n_stop, n_company, n_shape, n_no_email, n_nameless - n_written, n_nameless;
END $$;
