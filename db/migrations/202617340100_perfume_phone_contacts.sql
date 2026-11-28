-- PERFUME — phone contacts (owner 2026-11-28 15:12 CT: "where are all the telephone numbers you got from my contacts in both phones?
-- some are assigned, but most are not. I need that filter, select from phone contacts").
--
-- The owner's two phones (+ Mac / iCloud / Hotmail address books) hold 2,510 contacts, sorted by section in TIO-Phone-Contacts.xlsx
-- (US perfume & distributors, NJ/NY/FL/CA, Mexico perfume, international, Mexico / US unknown, trucking kept apart). Only the perfume
-- ones were imported as companies; the rest had nowhere to live. They live HERE as a pick list — never as companies:
--   * one row per phone contact: name, the company text they carried, phones, emails, country, section, why, which address books;
--   * when the owner adds a person to a company from "Pick from phone contacts", the new perfume.contact_people row is linked back
--     (assigned_person_id / assigned_company_id / assigned_at / assigned_by) — the pick list then shows who it went to.
--   * import_key (name + sorted phones + emails) makes a re-import replace, never duplicate.
--
-- CANONICAL-CHECK: phone_contact_pick_list. NOT a second contact or company table: perfume.contact_companies / perfume.contact_people
--   stay the one record of every company and person. A phone_contacts row is raw address-book data the owner picks FROM; picking it
--   writes a perfume.contact_people row through company-people.service.ts and only stamps the link here. No money, no balance.

BEGIN;

CREATE TABLE IF NOT EXISTS perfume.phone_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text,
  company_text text,
  phones text[] NOT NULL DEFAULT '{}'::text[],
  phone_keys text[] GENERATED ALWAYS AS (perfume.phone_keys(phones)) STORED,
  emails text[] NOT NULL DEFAULT '{}'::text[],
  country text,
  section text,
  why text,
  books text,
  import_key text NOT NULL,
  assigned_person_id uuid REFERENCES perfume.contact_people(id),
  assigned_company_id uuid REFERENCES perfume.contact_companies(id),
  assigned_at timestamptz,
  assigned_by uuid REFERENCES identity.users(id),
  imported_by uuid REFERENCES identity.users(id),
  imported_at timestamptz NOT NULL DEFAULT now(),
  CHECK (name IS NOT NULL OR cardinality(phones) > 0 OR cardinality(emails) > 0),
  CHECK ((assigned_person_id IS NULL) = (assigned_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_perfume_phone_contacts_key ON perfume.phone_contacts (import_key);
CREATE INDEX IF NOT EXISTS idx_perfume_phone_contacts_phone_keys ON perfume.phone_contacts USING gin (phone_keys);
CREATE INDEX IF NOT EXISTS idx_perfume_phone_contacts_section ON perfume.phone_contacts (section);

ALTER TABLE perfume.phone_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.phone_contacts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS phone_contacts_owner_only ON perfume.phone_contacts;
CREATE POLICY phone_contacts_owner_only ON perfume.phone_contacts FOR ALL
  USING ((SELECT perfume.is_owner())) WITH CHECK ((SELECT perfume.is_owner()));

-- Address-book rows are replaced by a re-import and stamped when picked; never deleted by the app.
GRANT SELECT, INSERT, UPDATE ON perfume.phone_contacts TO ih35_app;

COMMIT;
