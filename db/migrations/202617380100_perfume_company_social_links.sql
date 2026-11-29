-- 202617380100 — PERFUME company social links.
-- Owner 2026-11-28 19:28 CT: "in customer and vendor profiles we need to have for facebook profiles, linkedin profiles etc."
-- perfume.contact_companies already has website and linkedin; this adds the other profiles. Plain text columns on the existing
-- table (no new table → no CANONICAL-CHECK block; RLS of perfume.contact_companies already ENABLED + FORCED, owner-only).
-- Idempotent: ADD COLUMN IF NOT EXISTS. Edits go through company-details.service.ts (history row per change); merges keep the
-- first non-blank value (company-merge.service.ts).
ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS facebook text;
ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS instagram text;
ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS tiktok text;
ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS x_handle text;
ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS whatsapp text;
ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS youtube text;
COMMENT ON COLUMN perfume.contact_companies.facebook IS 'Facebook page URL (owner 2026-11-28 19:28 CT)';
COMMENT ON COLUMN perfume.contact_companies.instagram IS 'Instagram profile URL or @handle';
COMMENT ON COLUMN perfume.contact_companies.tiktok IS 'TikTok profile URL or @handle';
COMMENT ON COLUMN perfume.contact_companies.x_handle IS 'X (Twitter) profile URL or @handle';
COMMENT ON COLUMN perfume.contact_companies.whatsapp IS 'WhatsApp business number or wa.me link';
COMMENT ON COLUMN perfume.contact_companies.youtube IS 'YouTube channel URL';
