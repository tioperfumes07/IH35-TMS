-- 202617430100 — SCENTSX AML declarations (CC1 L.54, landed by LEAD). Owner 2026-11-28 21:58 CT: "the no association to money launder
-- document … link them to profiles for vendors or customers, and that should appear in profile". One signed "no association with
-- money laundering" declaration per customer (contact_company_id) or vendor (perfume_vendor_id) — exactly one party. The signed copy is a
-- docs.files row. Void-only (never deleted; a new signing is a new row). Same owner-only RLS as party_kyc / tax_forms / pagares (202616960100).
BEGIN;
CREATE TABLE IF NOT EXISTS scentsx.aml_declarations (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operating_company_id uuid NOT NULL REFERENCES org.companies(id),
  contact_company_id   uuid REFERENCES perfume.contact_companies(id),
  perfume_vendor_id    uuid REFERENCES perfume.vendors(id),
  signed_by_name       text NOT NULL CHECK (length(btrim(signed_by_name)) > 0),
  signed_by_title      text,
  signed_on            date NOT NULL,
  expires_on           date NOT NULL,
  file_id              uuid NOT NULL REFERENCES docs.files(id),
  voided_at            timestamptz,
  voided_reason        text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  created_by_user_id   uuid REFERENCES identity.users(id),
  CONSTRAINT chk_aml_party CHECK (num_nonnulls(contact_company_id, perfume_vendor_id) = 1),
  CONSTRAINT chk_aml_expiry CHECK (expires_on >= signed_on),
  CONSTRAINT chk_aml_void_reason CHECK (voided_at IS NULL OR length(btrim(coalesce(voided_reason, ''))) > 0)
);
CREATE INDEX IF NOT EXISTS aml_declarations_company_idx ON scentsx.aml_declarations (contact_company_id) WHERE contact_company_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS aml_declarations_vendor_idx ON scentsx.aml_declarations (perfume_vendor_id) WHERE perfume_vendor_id IS NOT NULL;
ALTER TABLE scentsx.aml_declarations ENABLE ROW LEVEL SECURITY;
ALTER TABLE scentsx.aml_declarations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS aml_declarations_owner_only ON scentsx.aml_declarations;
CREATE POLICY aml_declarations_owner_only ON scentsx.aml_declarations FOR ALL
  USING (identity.is_lucia_bypass() OR (operating_company_id::text = current_setting('app.operating_company_id', true)
         AND identity.current_user_role() = 'Owner'::identity.role_enum))
  WITH CHECK (identity.is_lucia_bypass() OR (operating_company_id::text = current_setting('app.operating_company_id', true)
         AND identity.current_user_role() = 'Owner'::identity.role_enum));
GRANT SELECT, INSERT, UPDATE ON scentsx.aml_declarations TO ih35_app;
COMMIT;
