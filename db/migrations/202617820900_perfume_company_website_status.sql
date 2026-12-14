-- PERFUME — website status beside the website (ROUND 144.3).
-- A company's website can stop answering (the domain is gone, or it is a parked page for sale). The website value is KEPT:
-- nothing is cleared or deleted. The status says what a check found and when, so the company card can show it and the research
-- engine stops reading that host as the company's own site while the status is dead or parked.
--   website_status         — NULL (never checked) | 'ok' | 'dead' | 'parked'
--   website_checked_at     — when the check was made
--   website_status_detail  — what the check saw (e.g. "the domain does not exist")
-- Additive and idempotent. perfume.contact_companies already has FORCE ROW LEVEL SECURITY and its owner-only policy; ih35_app
-- already holds SELECT / INSERT / UPDATE on the table, which covers new columns. CC-3 band: HH=09 (202617820900).

ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS website_status text;
ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS website_checked_at timestamptz;
ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS website_status_detail text;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contact_companies_website_status_chk' AND conrelid = 'perfume.contact_companies'::regclass) THEN
    ALTER TABLE perfume.contact_companies ADD CONSTRAINT contact_companies_website_status_chk
      CHECK (website_status IS NULL OR website_status IN ('ok', 'dead', 'parked'));
  END IF;
END $$;
