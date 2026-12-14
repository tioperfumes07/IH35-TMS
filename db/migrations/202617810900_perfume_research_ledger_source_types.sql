-- PERFUME — Contact Match Engine ledger: source_type gains 4 values (ROUND 133.3 follow-up).
-- The rules file apps/backend/src/perfume/contact-match.rules.ts (type SourceType) has 13 source types; the ledger's
-- CHECK had 9. A rejected candidate from a press page, a people-search page, an import, or an owner ruling could not be
-- stored, and the design keeps rejected candidates. This makes the CHECK list the same 13 values.
-- Idempotent: drop the CHECK if present, add it again. No row is changed or removed (the append-only triggers stay).
-- tools/guards/research-ledger-append-only.mjs fails when this list and the SourceType union differ. CC-3 band: HH=09.

ALTER TABLE perfume.research_candidates DROP CONSTRAINT IF EXISTS research_candidates_source_type_check;
ALTER TABLE perfume.research_candidates ADD CONSTRAINT research_candidates_source_type_check
  CHECK (source_type IN ('own_site', 'own_social', 'tenant_page', 'registry', 'linkedin', 'owner_mail', 'owner_phone_card',
                         'owner_ruling', 'search_summary', 'directory', 'people_search', 'press', 'import'));
