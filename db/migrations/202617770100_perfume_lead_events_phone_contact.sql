-- L.178 (owner 12-13-2026 11:58 CT: "many of my cel contacts don't have a country code, USA or Mexico and you assigned one. Verify").
-- Restoring a phone contact's numbers to what his phone book has needs a history row per phone contact. The entity CHECK never listed
-- 'phone_contact' — and never listed 'person_title', which company-people.service already logs (title rename / merge), so those
-- writes failed the CHECK. Widen it to the entities the code writes. Additive (a wider CHECK); no data change.
ALTER TABLE perfume.lead_events DROP CONSTRAINT IF EXISTS lead_events_entity_check;
ALTER TABLE perfume.lead_events ADD CONSTRAINT lead_events_entity_check
  CHECK (entity IN ('company', 'person', 'catalog_value', 'campaign', 'segment', 'trade', 'trade_buyer', 'contact_upload', 'person_title', 'phone_contact'));
