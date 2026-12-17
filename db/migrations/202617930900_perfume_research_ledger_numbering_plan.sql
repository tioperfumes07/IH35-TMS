-- PERFUME — research ledger: source_type gains 'numbering_plan' (ROUND 180.3). The country code of a number on file was set by the handset
-- it was saved on; the phone region resolver (libphonenumber, ROUND 180.1) answers from the numbering plan and the contact's own place.
-- Its answers are stored as ledger rows by the double-country-code pass (180.3) and the sweep (180.2).
--
-- The CHECK is the same 15 values as SourceType in contact-match.rules.ts and SOURCE_TYPES in the ledger service (guard:
-- tools/guards/research-ledger-append-only.mjs). Idempotent: dropped if present, added again. No row is changed or removed, no grant or
-- policy is touched. CC-3 band HH=09, claimed in #30952.

ALTER TABLE perfume.research_candidates DROP CONSTRAINT IF EXISTS research_candidates_source_type_check;
ALTER TABLE perfume.research_candidates ADD CONSTRAINT research_candidates_source_type_check
  CHECK (source_type IN ('own_site', 'own_social', 'tenant_page', 'registry', 'linkedin', 'owner_mail', 'owner_phone_card',
                         'owner_ruling', 'search_summary', 'directory', 'people_search', 'press', 'import', 'google_place', 'numbering_plan'));
