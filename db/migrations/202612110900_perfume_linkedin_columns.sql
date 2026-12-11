-- PERFUME — LinkedIn store on contact_people (ROUND 103.4, CC-3 2026-12-11):
-- four nullable columns to hold the LinkedIn profile URL, inferred title, location,
-- and the last time the profile was checked. Idempotent.
ALTER TABLE perfume.contact_people
  ADD COLUMN IF NOT EXISTS linkedin_url       text,
  ADD COLUMN IF NOT EXISTS linkedin_title     text,
  ADD COLUMN IF NOT EXISTS linkedin_location  text,
  ADD COLUMN IF NOT EXISTS linkedin_checked_at timestamptz;
COMMENT ON COLUMN perfume.contact_people.linkedin_url      IS 'LinkedIn profile URL (https://linkedin.com/in/...)';
COMMENT ON COLUMN perfume.contact_people.linkedin_title    IS 'Job title as shown on LinkedIn (not user-editable once set by LEAD)';
COMMENT ON COLUMN perfume.contact_people.linkedin_location IS 'Location string from LinkedIn profile (city, state, country)';
COMMENT ON COLUMN perfume.contact_people.linkedin_checked_at IS 'When the LinkedIn reader last checked this person';
