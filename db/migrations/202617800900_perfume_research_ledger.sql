-- PERFUME — Contact Match Engine ledger (ROUND 133.3, PR-A; design 12-13-2026 §3).
-- Owner 2026-12-13: "I don't know how many have been lost or disregarded because a coder is not performing the
-- correct research" — every fact a researcher or the engine finds is kept forever, applied or not, with the reason.
--
--   perfume.research_candidates — one row per fact found (phone, address, website, person…), its source and decision.
--   perfume.research_attempts   — one row per search/read attempt, so "none" can be told from "not finished".
--
-- APPEND-ONLY. A candidate's value, source and evidence never change and no row is ever deleted; only the decision
-- fields (decision, reason, decided_at, decided_by) may be updated. Enforced three ways: column-level grant,
-- BEFORE UPDATE/DELETE triggers below, and tools/guards/research-ledger-append-only.mjs.
-- CREATE-only and idempotent. CC-3 band: HH=09 (202617800900).

CREATE TABLE IF NOT EXISTS perfume.research_candidates (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid REFERENCES perfume.contact_companies(id),
  person_id     uuid REFERENCES perfume.contact_people(id),
  kind          text NOT NULL CHECK (kind IN ('phone', 'address', 'city', 'state', 'country', 'website', 'facebook',
                  'instagram', 'linkedin', 'person_name', 'person_title', 'company_name', 'belongs_to_company')),
  value         text NOT NULL CHECK (btrim(value) <> ''),
  source_type   text NOT NULL CHECK (source_type IN ('own_site', 'own_social', 'tenant_page', 'registry', 'linkedin',
                  'owner_mail', 'owner_phone_card', 'search_summary', 'directory')),
  source_url    text NOT NULL DEFAULT '',
  evidence_file text,
  found_at      timestamptz NOT NULL DEFAULT now(),
  found_by      text NOT NULL CHECK (found_by IN ('engine', 'cc1', 'cc2', 'cc3', 'lead')),
  score         integer CHECK (score IS NULL OR (score >= 0 AND score <= 100)),
  decision      text NOT NULL DEFAULT 'queued' CHECK (decision IN ('applied', 'queued', 'rejected', 'superseded')),
  reason        text,
  decided_at    timestamptz,
  decided_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (company_id IS NOT NULL OR person_id IS NOT NULL)
);

-- The same fact from the same page is stored once (the backfill loader is safe to run twice).
CREATE UNIQUE INDEX IF NOT EXISTS research_candidates_fact_uniq
  ON perfume.research_candidates (COALESCE(company_id, '00000000-0000-0000-0000-000000000000'::uuid),
                                  COALESCE(person_id, '00000000-0000-0000-0000-000000000000'::uuid), kind, value, source_url);
CREATE INDEX IF NOT EXISTS research_candidates_company_idx  ON perfume.research_candidates (company_id);
CREATE INDEX IF NOT EXISTS research_candidates_person_idx   ON perfume.research_candidates (person_id) WHERE person_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS research_candidates_decision_idx ON perfume.research_candidates (decision);

CREATE TABLE IF NOT EXISTS perfume.research_attempts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES perfume.contact_companies(id),
  method       text NOT NULL CHECK (btrim(method) <> ''),
  query        text NOT NULL DEFAULT '',
  result_count integer CHECK (result_count IS NULL OR result_count >= 0),
  at           timestamptz NOT NULL DEFAULT now()
);

-- One attempt per company + method + query + moment; a later re-run of the same query is a new row (new "at").
CREATE UNIQUE INDEX IF NOT EXISTS research_attempts_uniq ON perfume.research_attempts (company_id, method, query, at);
CREATE INDEX IF NOT EXISTS research_attempts_company_idx ON perfume.research_attempts (company_id);

-- Append-only, in the database itself (holds for every role, including a migration or a psql session).
CREATE OR REPLACE FUNCTION perfume.research_candidates_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'perfume.research_candidates is append-only: rows are never deleted';
    END IF;
    IF (to_jsonb(NEW) - 'decision' - 'reason' - 'decided_at' - 'decided_by')
       IS DISTINCT FROM (to_jsonb(OLD) - 'decision' - 'reason' - 'decided_at' - 'decided_by') THEN
      RAISE EXCEPTION 'perfume.research_candidates is append-only: only decision, reason, decided_at, decided_by may change';
    END IF;
    RETURN NEW;
  END $$;

CREATE OR REPLACE FUNCTION perfume.research_attempts_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
  BEGIN
    RAISE EXCEPTION 'perfume.research_attempts is append-only: rows are never updated or deleted';
  END $$;

DROP TRIGGER IF EXISTS research_candidates_append_only ON perfume.research_candidates;
CREATE TRIGGER research_candidates_append_only BEFORE UPDATE OR DELETE ON perfume.research_candidates
  FOR EACH ROW EXECUTE FUNCTION perfume.research_candidates_append_only();

DROP TRIGGER IF EXISTS research_attempts_append_only ON perfume.research_attempts;
CREATE TRIGGER research_attempts_append_only BEFORE UPDATE OR DELETE ON perfume.research_attempts
  FOR EACH ROW EXECUTE FUNCTION perfume.research_attempts_append_only();

ALTER TABLE perfume.research_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.research_candidates FORCE ROW LEVEL SECURITY;
ALTER TABLE perfume.research_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.research_attempts FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS research_candidates_owner_only ON perfume.research_candidates;
CREATE POLICY research_candidates_owner_only ON perfume.research_candidates FOR ALL
  USING ((SELECT perfume.is_owner())) WITH CHECK ((SELECT perfume.is_owner()));

DROP POLICY IF EXISTS research_attempts_owner_only ON perfume.research_attempts;
CREATE POLICY research_attempts_owner_only ON perfume.research_attempts FOR ALL
  USING ((SELECT perfume.is_owner())) WITH CHECK ((SELECT perfume.is_owner()));

-- Grants: never DELETE; UPDATE only on the four decision columns; attempts are insert + read only.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ih35_app') THEN
    EXECUTE 'REVOKE ALL ON perfume.research_candidates FROM ih35_app';
    EXECUTE 'REVOKE ALL ON perfume.research_attempts FROM ih35_app';
    EXECUTE 'GRANT SELECT, INSERT ON perfume.research_candidates TO ih35_app';
    EXECUTE 'GRANT UPDATE (decision, reason, decided_at, decided_by) ON perfume.research_candidates TO ih35_app';
    EXECUTE 'GRANT SELECT, INSERT ON perfume.research_attempts TO ih35_app';
  END IF;
END $$;
