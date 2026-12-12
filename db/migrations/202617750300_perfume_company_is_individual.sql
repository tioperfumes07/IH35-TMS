-- 202617750300 — L.151 (owner 12-12-2026 13:50 CT): "should suggest a company but if it is a physical person then it will be a
-- customer. Ok yes add that checkbox." Measured live 13:45 CT: of 3,182 companies, 525 are named with an email address and 246 carry
-- the same name as the one person on them (e.g. "Gerardo Rangel") — people saved as companies.
-- is_individual = true: this record is a physical person (no company). QuickBooks style: the customer is the person; no company is
-- invented. Default false; the owner sets it per record (no bulk guess in this migration). Lead band. Idempotent.
BEGIN;
ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS is_individual boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN perfume.contact_companies.is_individual IS
  'A physical person with no company (e.g. a walk-in or WhatsApp customer). The record shows the person''s name; no company name is invented.';
COMMIT;
