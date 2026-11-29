-- PERFUME — a company has divisions; each contact person belongs to one (owner 2026-11-28 21:45 CT: "a company might have many
-- divisions, so a contact amine for bs group is in perfume division, mauricio bs group is licor division, for van caem, claudia is
-- perfume division, thiery is licor division"). Additive, nullable, idempotent. The choices offered start with Perfume / Liquor and
-- grow with what the owner types (the app lists the divisions already on file).
ALTER TABLE perfume.contact_people ADD COLUMN IF NOT EXISTS division text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contact_people_division_len') THEN
    ALTER TABLE perfume.contact_people ADD CONSTRAINT contact_people_division_len CHECK (division IS NULL OR length(btrim(division)) BETWEEN 1 AND 60);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_perfume_contact_people_division ON perfume.contact_people (company_id, division) WHERE archived_at IS NULL AND division IS NOT NULL;
