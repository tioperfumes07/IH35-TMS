-- 202617490100 — PERFUME company tasks + company documents (CC3 L.58.5 / L.58.6, applied by P1 2026-11-29).
--
-- Owner 2026-11-29 11:56 CT: "fully wire ... customers, vendors". QuickBooks / NetSuite "Activities": each company in the desk gets
-- follow-up tasks (title, due date, assignee, done / reopen / void) and a Documents tab (KYC files, signed pagarés, tax forms, plus
-- general files linked to the company).
--
-- CANONICAL-CHECK: crm_activity + company_document_link. No existing table holds a to-do per perfume company
--   (perfume.company_notes is free text, not a dated task). perfume.company_documents only LINKS a docs.files row to a company;
--   the file itself stays in docs.files (the canonical file hub). No GL posting, no money. Void-not-delete with reason.

BEGIN;

CREATE TABLE IF NOT EXISTS perfume.company_tasks (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid        NOT NULL REFERENCES perfume.contact_companies(id),
  person_id    uuid        REFERENCES perfume.contact_people(id),
  title        text        NOT NULL CHECK (char_length(btrim(title)) > 0 AND char_length(title) <= 500),
  due_on       date,
  done_at      timestamptz,
  done_by      uuid        REFERENCES identity.users(id),
  assigned_to  uuid        REFERENCES identity.users(id),
  note         text        CHECK (char_length(note) <= 5000),
  voided_at    timestamptz,
  voided_by    uuid        REFERENCES identity.users(id),
  void_reason  text,
  created_by   uuid        NOT NULL REFERENCES identity.users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid        REFERENCES identity.users(id),
  updated_at   timestamptz,
  CONSTRAINT company_tasks_void_reason CHECK (voided_at IS NULL OR char_length(btrim(coalesce(void_reason, ''))) > 0)
);
CREATE INDEX IF NOT EXISTS company_tasks_company_idx ON perfume.company_tasks (company_id) WHERE voided_at IS NULL;
CREATE INDEX IF NOT EXISTS company_tasks_assigned_open_idx ON perfume.company_tasks (assigned_to, due_on) WHERE voided_at IS NULL AND done_at IS NULL;

CREATE TABLE IF NOT EXISTS perfume.company_documents (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid        NOT NULL REFERENCES perfume.contact_companies(id),
  file_id      uuid        NOT NULL REFERENCES docs.files(id),
  label        text        CHECK (char_length(label) <= 200),
  voided_at    timestamptz,
  voided_by    uuid        REFERENCES identity.users(id),
  void_reason  text,
  created_by   uuid        NOT NULL REFERENCES identity.users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT company_documents_void_reason CHECK (voided_at IS NULL OR char_length(btrim(coalesce(void_reason, ''))) > 0)
);
CREATE INDEX IF NOT EXISTS company_documents_company_idx ON perfume.company_documents (company_id) WHERE voided_at IS NULL;

ALTER TABLE perfume.company_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.company_tasks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_tasks_owner_only ON perfume.company_tasks;
CREATE POLICY company_tasks_owner_only ON perfume.company_tasks FOR ALL USING ((SELECT perfume.is_owner())) WITH CHECK ((SELECT perfume.is_owner()));

ALTER TABLE perfume.company_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.company_documents FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_documents_owner_only ON perfume.company_documents;
CREATE POLICY company_documents_owner_only ON perfume.company_documents FOR ALL USING ((SELECT perfume.is_owner())) WITH CHECK ((SELECT perfume.is_owner()));

-- void-not-delete: the app role may read, insert and stamp; never DELETE.
GRANT SELECT, INSERT, UPDATE ON perfume.company_tasks TO ih35_app;
GRANT SELECT, INSERT, UPDATE ON perfume.company_documents TO ih35_app;

COMMIT;
