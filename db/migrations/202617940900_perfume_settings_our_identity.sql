-- 202617940900 — ROUND 180.3c: OUR OWN NUMBER IS NEVER A COUNTERPARTY'S. Owner finding 12-17-2026: (956) 725-5557 is TIO Perfumes'
-- own line and is on file as the main phone of two counterparties (Master Database import). The rule (gateOurOwnValue,
-- contact-match.rules.ts, #30961) takes our identity from tenant config, never from the rules module: it lives here, in the desk
-- settings row (perfume.settings rules -> our_identity: phones / emails / domains), edited by the owner through PUT /api/v1/perfume/rules.
-- Seeds our own line and our own domain ONLY when the key is absent — an owner's edit is never replaced. No contact row is touched:
-- the two profiles that carry the number are the owner's to correct. Idempotent. CC-3 HH=09, claim #30962.
UPDATE perfume.settings
   SET rules = rules || jsonb_build_object('our_identity', jsonb_build_object(
         'phones', jsonb_build_array('(956) 725-5557'), 'emails', jsonb_build_array(), 'domains', jsonb_build_array('tioperfumes.com'))),
       updated_at = now()
 WHERE id = 1 AND NOT (rules ? 'our_identity');
