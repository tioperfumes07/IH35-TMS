-- 202617600200 — PERFUME items.pack_unit + contact_companies.payment_method_id (CC2 L.68.2 work; CC2 out of usage 11-30, landed by P1).
--
-- CANONICAL-CHECK: pack_unit is a value of the canonical perfume.catalog_values kind 'packaging_unit' (202617600100), validated in
--   items.service (no FK: catalog values are archived, never deleted). payment_method_id points at the canonical catalogs.payment_methods
--   (the same list Receive payment / Pay bill use). Additive, nullable columns on existing RLS-forced tables. No money, no GL.

ALTER TABLE perfume.items
  ADD COLUMN IF NOT EXISTS pack_unit text CHECK (pack_unit IS NULL OR length(btrim(pack_unit)) BETWEEN 1 AND 80);

ALTER TABLE perfume.contact_companies
  ADD COLUMN IF NOT EXISTS payment_method_id uuid REFERENCES catalogs.payment_methods(id);
