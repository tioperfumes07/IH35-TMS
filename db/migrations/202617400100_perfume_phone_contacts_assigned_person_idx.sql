-- PERFUME — speed (owner 2026-11-28 19:49 CT: "i need more speed, the back buttons take forever").
-- Measured in prod EXPLAIN ANALYZE 20:45 CT: every Leads / Customers / Vendors list call runs the "from my phones" count
-- (contacts.service ORIGIN_SQL.phone: phone_contacts JOIN contact_people ON pp.id = pc.assigned_person_id), and with no index on
-- assigned_person_id it scanned all of phone_contacts once per company — 1,994 scans, 595 ms of the list's 621 ms counts query.
-- Small table (1,184 rows): a plain CREATE INDEX IF NOT EXISTS is instant and idempotent.
CREATE INDEX IF NOT EXISTS idx_perfume_phone_contacts_assigned_person
  ON perfume.phone_contacts (assigned_person_id) WHERE archived_at IS NULL AND assigned_person_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_perfume_phone_contacts_assigned_company
  ON perfume.phone_contacts (assigned_company_id) WHERE archived_at IS NULL AND assigned_company_id IS NOT NULL;
