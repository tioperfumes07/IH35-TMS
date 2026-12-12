-- LinkedIn store columns on perfume.contact_people (ROUND 103.4).
-- PR #30558 shipped POST /api/v1/perfume/people/linkedin (linkedin.service.ts) without the columns it writes:
-- live call returned 500 "column p.linkedin_url does not exist". Additive, idempotent, no data change.
ALTER TABLE perfume.contact_people ADD COLUMN IF NOT EXISTS linkedin_url text;
ALTER TABLE perfume.contact_people ADD COLUMN IF NOT EXISTS linkedin_title text;
ALTER TABLE perfume.contact_people ADD COLUMN IF NOT EXISTS linkedin_location text;
ALTER TABLE perfume.contact_people ADD COLUMN IF NOT EXISTS linkedin_checked_at timestamptz;
