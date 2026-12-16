-- PERFUME — a freemail address is a PERSON, never a company (ROUND 178.1). Owner 12-16-2026 06:08 CT: "it is impossible for all
-- those leaked emails to be linked to a company, you probably created the email as a company. this is wrong".
--
-- ROOT CAUSE: apps/backend/src/perfume/leads.service.ts companyNameFor() (since #29869): a row with no company and a freemail
-- address fell through to `blank(f.person) ?? email`, so the row was minted as its own contact_company named after the address
-- (contacts.import.ts then inserted whatever name a record carried — the Master Database file path did the same). 465 such rows
-- were deleted by the owner's order through the app (POST /contacts/no-company-name/delete, 12-16 12:16Z): this migration removes
-- NOTHING; it only stops the class from coming back.
--
--   * perfume.free_mail_domains — THE freemail list, a table (the owner adds a domain without a deploy); seeded from
--     apps/backend/src/perfume/free-mail.ts. perfume.is_free_mail(domain) = the table, plus the big providers' country domains
--     (gmail.*, yahoo.*, hotmail.* …) and ISP sub-domains, exactly as free-mail.ts isFreeMail().
--   * perfume.is_freemail_named(name, domain): the name is just an address at a freemail domain and the row has no own domain.
--   * refuse_freemail_company (BEFORE INSERT, and UPDATE OF name/domain): no session, no ingest path, may write such a company.
-- Idempotent. CC-1 band HH=00, claimed in CLAIMED-MIGRATION-NUMBERS.json (#30915). Guard: scripts/verify-no-freemail-company-minted.mjs.

CREATE TABLE IF NOT EXISTS perfume.free_mail_domains (
  domain     text PRIMARY KEY CHECK (domain = lower(btrim(domain)) AND domain LIKE '%_._%' AND position('@' in domain) = 0),
  note       text,
  added_at   timestamptz NOT NULL DEFAULT now(),
  added_by   uuid
);
ALTER TABLE perfume.free_mail_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.free_mail_domains FORCE ROW LEVEL SECURITY;
-- A public list of mail providers: every session reads it (the trigger below runs as whoever writes a company, the engine too);
-- only the owner adds to it. No DELETE is granted.
DROP POLICY IF EXISTS free_mail_domains_read ON perfume.free_mail_domains;
CREATE POLICY free_mail_domains_read ON perfume.free_mail_domains FOR SELECT USING (true);
DROP POLICY IF EXISTS free_mail_domains_owner_insert ON perfume.free_mail_domains;
CREATE POLICY free_mail_domains_owner_insert ON perfume.free_mail_domains FOR INSERT WITH CHECK ((SELECT perfume.is_owner()));
DROP POLICY IF EXISTS free_mail_domains_owner_update ON perfume.free_mail_domains;
CREATE POLICY free_mail_domains_owner_update ON perfume.free_mail_domains FOR UPDATE USING ((SELECT perfume.is_owner())) WITH CHECK ((SELECT perfume.is_owner()));
GRANT SELECT, INSERT, UPDATE ON perfume.free_mail_domains TO ih35_app;

INSERT INTO perfume.free_mail_domains (domain) VALUES
  ('gmail.com'), ('googlemail.com'), ('hotmail.com'), ('hotmail.es'), ('hotmail.com.mx'), ('hotmail.co.uk'), ('hotmail.fr'), ('hotmail.it'),
  ('yahoo.com'), ('yahoo.com.mx'), ('yahoo.es'), ('yahoo.co.uk'), ('yahoo.fr'), ('yahoo.it'), ('yahoo.de'), ('yahoo.ca'),
  ('yahoo.com.ar'), ('yahoo.com.br'), ('ymail.com'), ('rocketmail.com'), ('aol.com'), ('outlook.com'), ('outlook.es'), ('live.com'),
  ('live.com.mx'), ('live.ca'), ('msn.com'), ('icloud.com'), ('me.com'), ('mac.com'), ('comcast.net'), ('att.net'),
  ('sbcglobal.net'), ('sbcglobel.net'), ('bellsouth.net'), ('verizon.net'), ('earthlink.net'), ('cox.net'), ('charter.net'), ('optonline.net'),
  ('roadrunner.com'), ('rr.com'), ('frontier.com'), ('frontiernet.net'), ('windstream.net'), ('juno.com'), ('netzero.net'), ('netzero.com'),
  ('prodigy.net.mx'), ('mail.com'), ('protonmail.com'), ('proton.me'), ('usa.com'), ('gmx.com'), ('gmx.net'), ('gmx.de'),
  ('web.de'), ('t-online.de'), ('yandex.ru'), ('yandex.com'), ('mail.ru'), ('qq.com'), ('163.com'), ('126.com'),
  ('naver.com'), ('libero.it'), ('orange.fr'), ('free.fr'), ('wanadoo.fr'), ('terra.com.br'), ('uol.com.br'), ('bol.com.br'),
  ('btinternet.com'), ('sky.com'), ('telus.net'), ('shaw.ca'), ('rogers.com'), ('sympatico.ca'), ('bigpond.com'), ('optusnet.com.au'),
  ('emirates.net.ae'), ('singnet.com.sg'), ('forthnet.gr'), ('otenet.gr'), ('rediffmail.com'), ('zoho.com'), ('aim.com'), ('inbox.com'),
  ('earthlink.com'), ('cableone.net'), ('btconnect.com'), ('btopenworld.com'), ('ntlworld.com'), ('virginmedia.com'), ('talktalk.net'), ('tiscali.co.uk'),
  ('tiscali.it'), ('alice.it'), ('tin.it'), ('laposte.net'), ('sfr.fr'), ('neuf.fr'), ('bluewin.ch'), ('hetnet.nl'),
  ('home.nl'), ('ziggo.nl'), ('planet.nl'), ('telenet.be'), ('skynet.be'), ('arcor.de'), ('freenet.de'), ('wp.pl'),
  ('o2.pl'), ('interia.pl'), ('seznam.cz'), ('abv.bg'), ('netscape.net'), ('excite.com'), ('lycos.com'), ('sina.com'),
  ('sohu.com'), ('hanmail.net'), ('daum.net'), ('nate.com'), ('globo.com'), ('ig.com.br'), ('eim.ae'), ('netvigator.com'),
  ('pacific.net.sg'), ('telmexmail.com'), ('infinitummail.com'), ('att.net.mx'), ('embarqmail.com'), ('centurylink.net'), ('q.com'), ('suddenlink.net'),
  ('mediacombb.net'), ('wowway.com'), ('twc.com'), ('hughes.net'), ('peoplepc.com'), ('bigpond.net.au'), ('iinet.net.au'), ('xtra.co.nz'),
  ('vodafone.com'), ('tutanota.com'), ('fastmail.com')
ON CONFLICT (domain) DO NOTHING;

CREATE OR REPLACE FUNCTION perfume.is_free_mail(p_domain text) RETURNS boolean
  LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN coalesce(btrim(p_domain), '') = '' THEN false ELSE
    EXISTS (SELECT 1 FROM perfume.free_mail_domains f WHERE f.domain = regexp_replace(lower(btrim(p_domain)), '^www\.', ''))
    OR regexp_replace(lower(btrim(p_domain)), '^www\.', '') ~ '^(gmail|googlemail|hotmail|yahoo|ymail|aol|outlook|live|msn|icloud|gmx|yandex|protonmail)\.'
    OR regexp_replace(lower(btrim(p_domain)), '^www\.', '') ~ '\.(forthnet\.gr|otenet\.gr|emirates\.net\.ae|singnet\.com\.sg|prodigy\.net\.mx|rr\.com)$'
  END
$$;

-- Is this name an address at a freemail domain, on a row with no own domain? (the name's domain decides; the row's domain must be
-- blank or freemail too)
CREATE OR REPLACE FUNCTION perfume.is_freemail_named(p_name text, p_domain text) RETURNS boolean
  LANGUAGE sql STABLE AS $$
  SELECT coalesce(p_name, '') ~ '^\s*[^@\s]+@[^@\s]+\.[^@\s]+\s*$'
     AND perfume.is_free_mail(split_part(lower(btrim(p_name)), '@', 2))
     AND (coalesce(btrim(p_domain), '') = '' OR perfume.is_free_mail(p_domain))
$$;

CREATE OR REPLACE FUNCTION perfume.refuse_freemail_company() RETURNS trigger
  LANGUAGE plpgsql AS $$
  BEGIN
    IF perfume.is_freemail_named(NEW.name, NEW.domain)
       AND (TG_OP = 'INSERT' OR NOT perfume.is_freemail_named(OLD.name, OLD.domain)) THEN
      RAISE EXCEPTION 'a freemail address is a person, not a company: % (ROUND 178.1)', NEW.name USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END $$;
DROP TRIGGER IF EXISTS refuse_freemail_company ON perfume.contact_companies;
CREATE TRIGGER refuse_freemail_company BEFORE INSERT OR UPDATE OF name, domain ON perfume.contact_companies
  FOR EACH ROW EXECUTE FUNCTION perfume.refuse_freemail_company();
