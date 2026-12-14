-- PERFUME — sister companies are NOT duplicates (ROUND 168.3). Owner 12-14-2026 16:38 CT, verbatim: "sister companies are not
-- merged into one, they are sister companies." Two companies that share an owner, a group, an address or a phone are LINKED, never
-- merged; a merge is only for the SAME company recorded twice.
--
--   * perfume.company_relations — one row per pair (company_id < related_company_id, so both directions read the same row and can
--     never disagree); kind sister | same_owner | same_group | parent | subsidiary (parent / subsidiary read from company_id's side);
--     status linked | proposed | declined. Nothing is deleted: a link is VOIDED (voided_at, voided_by, void_reason).
--   * FORCED RLS. The owner reads, links, decides and voids. The research engine may only PROPOSE (status 'proposed',
--     proposed_by 'engine'): it never links, decides or voids — the owner does.
--   * Backfill from the owner's own word only: RS Trading <-> Liberty Perfumes Inc., same_owner, "Harish Rajwani, per Jorge 12-14-2026".
--     Written only where both companies exist (a fresh database has neither).
-- Idempotent. Guard: scripts/verify-sister-not-merge.mjs. CC-3 band HH=09.

CREATE TABLE IF NOT EXISTS perfume.company_relations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         uuid NOT NULL REFERENCES perfume.contact_companies(id),
  related_company_id uuid NOT NULL REFERENCES perfume.contact_companies(id),
  kind               text NOT NULL CHECK (kind IN ('sister', 'same_owner', 'same_group', 'parent', 'subsidiary')),
  status             text NOT NULL DEFAULT 'linked' CHECK (status IN ('linked', 'proposed', 'declined')),
  note               text CHECK (note IS NULL OR length(note) <= 1000),
  evidence           text CHECK (evidence IS NULL OR length(evidence) <= 4000),
  proposed_by        text NOT NULL DEFAULT 'owner' CHECK (proposed_by IN ('owner', 'engine', 'owner_ruling')),
  created_by         uuid REFERENCES identity.users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  decided_by         uuid REFERENCES identity.users(id),
  decided_at         timestamptz,
  voided_at          timestamptz,
  voided_by          uuid REFERENCES identity.users(id),
  void_reason        text CHECK (void_reason IS NULL OR length(void_reason) <= 500),
  CONSTRAINT company_relations_ordered CHECK (company_id < related_company_id)
);
-- One live relation per pair.
CREATE UNIQUE INDEX IF NOT EXISTS company_relations_pair_live ON perfume.company_relations (company_id, related_company_id) WHERE voided_at IS NULL;
CREATE INDEX IF NOT EXISTS company_relations_related_idx ON perfume.company_relations (related_company_id);

-- No delete, and a stored pair / kind / origin never changes: only the decision and the void move.
CREATE OR REPLACE FUNCTION perfume.company_relations_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'company relations are never deleted: void them' USING ERRCODE = '42501';
    END IF;
    IF NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.related_company_id IS DISTINCT FROM OLD.related_company_id
       OR NEW.proposed_by IS DISTINCT FROM OLD.proposed_by OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.evidence IS DISTINCT FROM OLD.evidence THEN
      RAISE EXCEPTION 'a company relation keeps its pair, origin and evidence' USING ERRCODE = '42501';
    END IF;
    IF OLD.voided_at IS NOT NULL THEN
      RAISE EXCEPTION 'a voided company relation is final' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END $$;
DROP TRIGGER IF EXISTS company_relations_guard ON perfume.company_relations;
CREATE TRIGGER company_relations_guard BEFORE UPDATE OR DELETE ON perfume.company_relations
  FOR EACH ROW EXECUTE FUNCTION perfume.company_relations_guard();

ALTER TABLE perfume.company_relations ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.company_relations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS company_relations_owner_read ON perfume.company_relations;
CREATE POLICY company_relations_owner_read ON perfume.company_relations FOR SELECT USING ((SELECT perfume.is_owner()));
DROP POLICY IF EXISTS company_relations_owner_insert ON perfume.company_relations;
CREATE POLICY company_relations_owner_insert ON perfume.company_relations FOR INSERT WITH CHECK ((SELECT perfume.is_owner()));
DROP POLICY IF EXISTS company_relations_owner_update ON perfume.company_relations;
CREATE POLICY company_relations_owner_update ON perfume.company_relations FOR UPDATE
  USING ((SELECT perfume.is_owner())) WITH CHECK ((SELECT perfume.is_owner()));
-- The engine: read, and insert a PROPOSAL only.
DROP POLICY IF EXISTS company_relations_engine_read ON perfume.company_relations;
CREATE POLICY company_relations_engine_read ON perfume.company_relations FOR SELECT USING ((SELECT perfume.is_research_engine()));
DROP POLICY IF EXISTS company_relations_engine_propose ON perfume.company_relations;
CREATE POLICY company_relations_engine_propose ON perfume.company_relations FOR INSERT
  WITH CHECK ((SELECT perfume.is_research_engine()) AND status = 'proposed' AND proposed_by = 'engine'
              AND decided_by IS NULL AND decided_at IS NULL AND voided_at IS NULL);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ih35_app') THEN
    EXECUTE 'REVOKE ALL ON perfume.company_relations FROM ih35_app';
    EXECUTE 'GRANT SELECT, INSERT ON perfume.company_relations TO ih35_app';
    EXECUTE 'GRANT UPDATE (kind, status, note, decided_by, decided_at, voided_at, voided_by, void_reason) ON perfume.company_relations TO ih35_app';
  END IF;
END $$;

-- The owner's ruling (12-14-2026): RS Trading and Liberty Perfumes Inc. are both Harish Rajwani's.
INSERT INTO perfume.company_relations (company_id, related_company_id, kind, status, note, evidence, proposed_by, decided_at)
SELECT least(a.id, b.id), greatest(a.id, b.id), 'same_owner', 'linked', 'Harish Rajwani, per Jorge 12-14-2026',
       'owner ruling 12-14-2026 (ROUND 168.3): both companies are Harish Rajwani''s', 'owner_ruling', now()
  FROM perfume.contact_companies a, perfume.contact_companies b
 WHERE a.id = 'ee66394f-e148-4002-8c3d-80eb83b48231'::uuid AND b.id = '199d4a99-5fd1-4881-a621-86ac48d8671a'::uuid
   AND NOT EXISTS (SELECT 1 FROM perfume.company_relations r
                    WHERE r.company_id = least(a.id, b.id) AND r.related_company_id = greatest(a.id, b.id) AND r.voided_at IS NULL);
