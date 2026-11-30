-- L.70.2: pack_unit on items + payment_method_id on contact_companies
-- CC-2 band HH 07 (202617600700); claimed on main before authoring.

ALTER TABLE perfume.items
  ADD COLUMN IF NOT EXISTS pack_unit text;

ALTER TABLE perfume.contact_companies
  ADD COLUMN IF NOT EXISTS payment_method_id uuid REFERENCES catalogs.payment_methods(id);
