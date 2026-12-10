-- PERFUME — canonical brand table (L.75.1 2026-12-10)
-- Pure DDL: CREATE perfume.brands + GRANT + seed INSERT VALUES.
-- Wrong-brand data repair (UPDATE perfume.items) is a separate migration requiring Neon rehearsal.

CREATE TABLE IF NOT EXISTS perfume.brands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_brand text NOT NULL UNIQUE,
  parent_house text,
  hk_code text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON perfume.brands TO ih35_app;

INSERT INTO perfume.brands (canonical_brand, parent_house, hk_code) VALUES
  ('LOLITA LEMPICKA', 'LOLITA LEMPICKA', NULL),
  ('RALPH LAUREN', 'RALPH LAUREN', NULL),
  ('PERRY ELLIS', 'PERRY ELLIS', NULL),
  ('JEAN PAUL GAULTIER', 'PUIG', NULL),
  ('DOLCE & GABBANA', 'DOLCE & GABBANA', NULL),
  ('COACH', 'TAPESTRY', NULL),
  ('OSCAR DE LA RENTA', 'OSCAR DE LA RENTA', NULL),
  ('ARIANA GRANDE', 'ARIANA GRANDE', NULL)
ON CONFLICT (canonical_brand) DO NOTHING;
