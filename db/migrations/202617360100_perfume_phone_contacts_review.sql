-- PERFUME — phone contacts review (owner 2026-11-28 17:24 CT: "telephone contacts not assigned should also be assigned a tab so i can
-- review, delete whichever dont belong, the same as with vendors and customers and leads and emails, multiple selector and option to
-- delete").
-- A phone contact the owner deletes is ARCHIVED (archived_at / archived_by / archive_reason), never removed: the review tab lists
-- Unassigned / Assigned / Deleted, "Put back" clears the archive, and the pick list (Find a contact) never offers an archived one.
-- No money; the columns ride perfume.phone_contacts' owner-only RLS and its grants (SELECT / INSERT / UPDATE to ih35_app).

BEGIN;

ALTER TABLE perfume.phone_contacts ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE perfume.phone_contacts ADD COLUMN IF NOT EXISTS archived_by uuid REFERENCES identity.users(id);
ALTER TABLE perfume.phone_contacts ADD COLUMN IF NOT EXISTS archive_reason text CHECK (archive_reason IS NULL OR length(archive_reason) <= 300);
CREATE INDEX IF NOT EXISTS idx_perfume_phone_contacts_review ON perfume.phone_contacts ((assigned_person_id IS NULL), (archived_at IS NULL));

COMMIT;
