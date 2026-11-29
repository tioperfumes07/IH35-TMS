-- PERFUME — the person-title catalog (owner 2026-11-28 21:58 CT: "we also need to create company title catalog, Sales, Ceo, Accountant,
-- President, Owner, Accounting, Accts receivables, etc. relevant to all types of titles, do not duplicate study correctly and create
-- corectly, so we do not create unecessary junk").
--
-- Studied on prod before writing (2026-11-28 22:00 CT): 290 distinct free-text titles on live contact_people, many of them not titles at
-- all (email-signature lines, addresses, sentences). So the catalog is ONE row per real job title, grouped by department, each with the
-- spellings it is known by (English + Spanish + the abbreviations seen on file) as aliases. No two rows share a name or an alias.
-- contact_people.title keeps the text as written (history); contact_people.title_id is the catalog pick the app filters, groups and
-- shows. Backfill links ONLY an exact match (case / spaces / trailing period ignored) to a catalog name or alias — no keyword guessing;
-- every other title stays unlinked for the owner to pick in the Title box.
BEGIN;

CREATE TABLE IF NOT EXISTS perfume.person_titles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department text NOT NULL CHECK (department IN ('Executive', 'Sales', 'Purchasing', 'Accounting & Finance', 'Operations & Logistics',
                                                 'Marketing', 'Administration & Legal', 'General')),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  aliases text[] NOT NULL DEFAULT '{}',
  sort_order int NOT NULL DEFAULT 1000,
  archived_at timestamptz,
  created_by uuid REFERENCES identity.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_perfume_person_titles_name ON perfume.person_titles (lower(btrim(name)));

INSERT INTO perfume.person_titles (department, name, aliases, sort_order) VALUES
  ('Executive', 'Owner', ARRAY['dueño', 'dueña', 'propietario', 'propietaria', 'founder & owner']::text[], 10),
  ('Executive', 'Co-Owner', ARRAY['co owner', 'socio', 'socia', 'partner']::text[], 20),
  ('Executive', 'Founder', ARRAY['fundador', 'fundadora']::text[], 30),
  ('Executive', 'Co-Founder', ARRAY['co founder', 'cofounder', 'cofundador']::text[], 40),
  ('Executive', 'President', ARRAY['presidente', 'presidenta']::text[], 50),
  ('Executive', 'President & CEO', ARRAY['president and ceo', 'presidente y director general']::text[], 60),
  ('Executive', 'CEO', ARRAY['chief executive officer', 'director general', 'directora general', 'ceo and founder', 'ceo and co-founder', 'co-founder & ceo']::text[], 70),
  ('Executive', 'COO', ARRAY['chief operating officer', 'director de operaciones', 'directora de operaciones']::text[], 80),
  ('Executive', 'CFO', ARRAY['chief financial officer', 'director de finanzas', 'directora de finanzas']::text[], 90),
  ('Executive', 'Vice President', ARRAY['vp', 'vicepresidente', 'vice-president']::text[], 100),
  ('Executive', 'Executive Vice President', ARRAY['evp']::text[], 110),
  ('Executive', 'Senior Vice President', ARRAY['svp']::text[], 120),
  ('Executive', 'General Manager', ARRAY['gerente general', 'gm', 'director gerente']::text[], 130),
  ('Executive', 'Managing Director', ARRAY['group managing director', 'md']::text[], 140),
  ('Executive', 'Director', ARRAY['directora']::text[], 150),
  ('Executive', 'Regional Director', ARRAY['regional director latam', 'director regional']::text[], 160),
  ('Executive', 'Country Manager', ARRAY['gerente de país', 'gerente pais']::text[], 170),
  ('Sales', 'Sales', ARRAY['ventas', 'ventas/sales', 'sales team', 'sales department', 'sales dept', 'equipo de ventas']::text[], 180),
  ('Sales', 'Sales Director', ARRAY['director of sales', 'director de ventas', 'directora de ventas', 'head of sales', 'sales head', 'vp of sales', 'vice president of sales']::text[], 190),
  ('Sales', 'Sales Manager', ARRAY['gerente de ventas', 'senior sales manager', 'regional sales manager', 'gerencia de ventas']::text[], 200),
  ('Sales', 'Sales Representative', ARRAY['sales rep', 'sales rep.', 'representante de ventas', 'vendedor', 'vendedora']::text[], 210),
  ('Sales', 'Sales Executive', ARRAY['ejecutivo de ventas', 'ejecutiva de ventas']::text[], 220),
  ('Sales', 'Sales Associate', ARRAY[]::text[], 230),
  ('Sales', 'Sales Assistant', ARRAY['asistente de ventas', 'executive sales assistant']::text[], 240),
  ('Sales', 'Sales Administrator', ARRAY['sales administration', 'administración de ventas']::text[], 250),
  ('Sales', 'Commercial Director', ARRAY['director comercial', 'directora comercial', 'gerente comercial']::text[], 260),
  ('Sales', 'Key Account Manager', ARRAY['kam', 'key accounts manager']::text[], 270),
  ('Sales', 'Account Manager', ARRAY['acount manager', 'ejecutivo de cuenta']::text[], 280),
  ('Sales', 'Area Manager', ARRAY['área manager', 'gerente de zona']::text[], 290),
  ('Sales', 'Business Development Manager', ARRAY['bdm', 'business development', 'desarrollo de negocios']::text[], 300),
  ('Sales', 'Business Development Representative', ARRAY['business development executive', 'bdr']::text[], 310),
  ('Sales', 'Export Manager', ARRAY['gerente de exportación', 'senior export manager', 'area export manager', 'sales export manager', 'head of export']::text[], 320),
  ('Sales', 'Export Director', ARRAY['director de exportación']::text[], 330),
  ('Sales', 'Export Assistant', ARRAY['export dept', 'export dept.', 'asistente de exportación']::text[], 340),
  ('Sales', 'International Sales Director', ARRAY['international director', 'international sales']::text[], 350),
  ('Sales', 'Travel Retail Manager', ARRAY['travel retail sales manager']::text[], 360),
  ('Sales', 'Customer Service', ARRAY['customer service rep.', 'customer service representative', 'servicio al cliente', 'atención a clientes']::text[], 370),
  ('Purchasing', 'Buyer', ARRAY['comprador', 'compradora', 'i am the buyer for the company']::text[], 380),
  ('Purchasing', 'Head Buyer', ARRAY['jefe de compras', 'senior buyer']::text[], 390),
  ('Purchasing', 'Purchasing Manager', ARRAY['gerente de compras', 'purchasing director', 'director de compras']::text[], 400),
  ('Purchasing', 'Purchasing', ARRAY['compras', 'purchasing department', 'departamento de compras']::text[], 410),
  ('Purchasing', 'Import Manager', ARRAY['gerente de importación', 'import']::text[], 420),
  ('Accounting & Finance', 'Accounting', ARRAY['contabilidad', 'accounting department']::text[], 430),
  ('Accounting & Finance', 'Accountant', ARRAY['contador', 'contadora', 'cpa']::text[], 440),
  ('Accounting & Finance', 'Controller', ARRAY['contralor', 'finance manager - controller']::text[], 450),
  ('Accounting & Finance', 'Assistant Controller', ARRAY[]::text[], 460),
  ('Accounting & Finance', 'Finance Manager', ARRAY['gerente de finanzas', 'finanzas', 'finance']::text[], 470),
  ('Accounting & Finance', 'Accounts Receivable', ARRAY['a/r', 'ar', 'cuentas por cobrar', 'a/r coordinator', 'accounts receivable coordinator', 'cobranza']::text[], 480),
  ('Accounting & Finance', 'Accounts Payable', ARRAY['a/p', 'ap', 'cuentas por pagar']::text[], 490),
  ('Accounting & Finance', 'Credit Manager', ARRAY['credit / accounts receivable manager', 'gerente de crédito', 'crédito y cobranza']::text[], 500),
  ('Accounting & Finance', 'Billing', ARRAY['facturación', 'invoices (facturas)']::text[], 510),
  ('Accounting & Finance', 'Treasurer', ARRAY['tesorero', 'tesorera']::text[], 520),
  ('Operations & Logistics', 'Operations Manager', ARRAY['gerente de operaciones', 'operations']::text[], 530),
  ('Operations & Logistics', 'Logistics Manager', ARRAY['gerente de logística', 'gerente de logistica']::text[], 540),
  ('Operations & Logistics', 'Logistics Coordinator', ARRAY['coordinador de logística', 'coordinadora de logística']::text[], 550),
  ('Operations & Logistics', 'Shipping Manager', ARRAY['shipping', 'embarques']::text[], 560),
  ('Operations & Logistics', 'Warehouse Manager', ARRAY['gerente de almacén', 'almacén', 'jefe de almacén']::text[], 570),
  ('Operations & Logistics', 'Inventory Manager', ARRAY['inventarios']::text[], 580),
  ('Operations & Logistics', 'Supply Chain Manager', ARRAY['supply planning manager', 'cadena de suministro']::text[], 590),
  ('Marketing', 'Marketing Manager', ARRAY['gerente de mercadotecnia', 'gerente de marketing']::text[], 600),
  ('Marketing', 'Marketing Director', ARRAY['director de marketing', 'director trade marketing']::text[], 610),
  ('Marketing', 'Brand Manager', ARRAY['gerente de marca']::text[], 620),
  ('Marketing', 'Trade Marketing', ARRAY['trade marketing specialist']::text[], 630),
  ('Marketing', 'Product Manager', ARRAY['gerente de producto']::text[], 640),
  ('Marketing', 'Public Relations', ARRAY['public relations manager', 'relaciones públicas']::text[], 650),
  ('Marketing', 'E-commerce Manager', ARRAY['ecommerce manager']::text[], 660),
  ('Administration & Legal', 'Executive Assistant', ARRAY['asistente ejecutiva', 'asistente de dirección']::text[], 670),
  ('Administration & Legal', 'Assistant', ARRAY['asistente', 'vp assistant']::text[], 680),
  ('Administration & Legal', 'Administration', ARRAY['admin', 'administración', 'administrador', 'administradora']::text[], 690),
  ('Administration & Legal', 'Office Manager', ARRAY['gerente de oficina']::text[], 700),
  ('Administration & Legal', 'Legal Representative', ARRAY['representante legal', 'rep. legal', 'apoderado', 'apoderado legal']::text[], 710),
  ('Administration & Legal', 'Legal Counsel', ARRAY['gerente jurídico', 'abogado', 'abogada', 'legal', 'jurídico']::text[], 720),
  ('Administration & Legal', 'Legal Assistant', ARRAY[]::text[], 730),
  ('Administration & Legal', 'Compliance Officer', ARRAY['oficial de cumplimiento', 'finance & compliance manager']::text[], 740),
  ('Administration & Legal', 'Human Resources', ARRAY['hr', 'recursos humanos']::text[], 750),
  ('General', 'Manager', ARRAY['gerente']::text[], 760),
  ('General', 'Project Manager', ARRAY['gerente de proyecto']::text[], 770),
  ('General', 'Contact', ARRAY['contacto']::text[], 780)
ON CONFLICT (lower(btrim(name))) DO NOTHING;

ALTER TABLE perfume.contact_people ADD COLUMN IF NOT EXISTS title_id uuid REFERENCES perfume.person_titles(id);
CREATE INDEX IF NOT EXISTS idx_perfume_contact_people_title_id ON perfume.contact_people (title_id) WHERE archived_at IS NULL AND title_id IS NOT NULL;

WITH k AS (
  SELECT p.id, lower(regexp_replace(btrim(p.title), '[.\s]+$', '')) AS t FROM perfume.contact_people p
   WHERE p.title_id IS NULL AND btrim(coalesce(p.title, '')) <> ''
), hit AS (
  SELECT k.id, t.id AS title_id FROM k JOIN perfume.person_titles t
    ON t.archived_at IS NULL AND (lower(t.name) = regexp_replace(k.t, '\s+', ' ', 'g') OR regexp_replace(k.t, '\s+', ' ', 'g') = ANY (t.aliases))
)
UPDATE perfume.contact_people p SET title_id = hit.title_id FROM hit WHERE p.id = hit.id;

ALTER TABLE perfume.person_titles ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.person_titles FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS person_titles_owner_only ON perfume.person_titles;
CREATE POLICY person_titles_owner_only ON perfume.person_titles FOR ALL USING ((SELECT perfume.is_owner())) WITH CHECK ((SELECT perfume.is_owner()));
GRANT SELECT, INSERT, UPDATE ON perfume.person_titles TO ih35_app;

COMMIT;
