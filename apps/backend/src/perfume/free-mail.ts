/**
 * PERFUME — personal / ISP e-mail domains (owner 2026-11-29 15:23 CT "you are not linking correctly").
 * An address at one of these says nothing about the company: two people at bellsouth.net are strangers, so the importer, the leads
 * upload, vendor linking and the duplicate engine must never group, name or match a company by such a domain. Before this there were
 * three different short lists (gmail/yahoo/hotmail …) and prod held a "Bellsouth" company with 4 unrelated businesses in it, plus
 * "Verizon", "Earthlink", "Yahoo", "Hotmail", "Gmail" companies. One list, one rule, used everywhere.
 */
const EXACT = [
  "gmail.com", "googlemail.com", "hotmail.com", "hotmail.es", "hotmail.com.mx", "hotmail.co.uk", "hotmail.fr", "hotmail.it", "yahoo.com", "yahoo.com.mx",
  "yahoo.es", "yahoo.co.uk", "yahoo.fr", "yahoo.it", "yahoo.de", "yahoo.ca", "yahoo.com.ar", "yahoo.com.br", "ymail.com", "rocketmail.com", "aol.com",
  "outlook.com", "outlook.es", "live.com", "live.com.mx", "live.ca", "msn.com", "icloud.com", "me.com", "mac.com", "comcast.net", "att.net",
  "sbcglobal.net", "sbcglobel.net", "bellsouth.net", "verizon.net", "earthlink.net", "cox.net", "charter.net", "optonline.net", "roadrunner.com",
  "rr.com", "frontier.com", "frontiernet.net", "windstream.net", "juno.com", "netzero.net", "netzero.com", "prodigy.net.mx", "mail.com",
  "protonmail.com", "proton.me", "usa.com", "gmx.com", "gmx.net", "gmx.de", "web.de", "t-online.de", "yandex.ru", "yandex.com", "mail.ru",
  "qq.com", "163.com", "126.com", "naver.com", "libero.it", "orange.fr", "free.fr", "wanadoo.fr", "terra.com.br", "uol.com.br", "bol.com.br",
  "btinternet.com", "sky.com", "telus.net", "shaw.ca", "rogers.com", "sympatico.ca", "bigpond.com", "optusnet.com.au", "emirates.net.ae",
  "singnet.com.sg", "forthnet.gr", "otenet.gr", "rediffmail.com", "zoho.com", "aim.com", "inbox.com", "earthlink.com", "cableone.net",
  // L.155c (live 12-12-2026 15:06 CT: "Btconnect" got website https://btconnect.com): more ISP / personal mail domains.
  "btconnect.com", "btopenworld.com", "ntlworld.com", "virginmedia.com", "talktalk.net", "tiscali.co.uk", "tiscali.it", "alice.it", "tin.it",
  "laposte.net", "sfr.fr", "neuf.fr", "bluewin.ch", "hetnet.nl", "home.nl", "ziggo.nl", "planet.nl", "telenet.be", "skynet.be", "arcor.de",
  "freenet.de", "wp.pl", "o2.pl", "interia.pl", "seznam.cz", "abv.bg", "netscape.net", "excite.com", "lycos.com", "sina.com", "sohu.com",
  "hanmail.net", "daum.net", "nate.com", "globo.com", "ig.com.br", "eim.ae", "netvigator.com", "pacific.net.sg", "telmexmail.com",
  "infinitummail.com", "att.net.mx", "embarqmail.com", "centurylink.net", "q.com", "suddenlink.net", "mediacombb.net", "wowway.com",
  "twc.com", "hughes.net", "peoplepc.com", "bigpond.net.au", "iinet.net.au", "xtra.co.nz", "vodafone.com", "tutanota.com", "fastmail.com",
];
/** The full set, for callers that look a domain up directly. */
export const FREE_MAIL: ReadonlySet<string> = new Set(EXACT);
/** Big providers answer on many country domains (yahoo.com.ph, hotmail.de …) and ISP sub-domains (atah.forthnet.gr). */
const PROVIDER_ROOT = /^(gmail|googlemail|hotmail|yahoo|ymail|aol|outlook|live|msn|icloud|gmx|yandex|protonmail)\./;
const ISP_SUFFIX = /\.(forthnet\.gr|otenet\.gr|emirates\.net\.ae|singnet\.com\.sg|prodigy\.net\.mx|rr\.com)$/;
export function isFreeMail(domain: string | null | undefined): boolean {
  const d = (domain ?? "").trim().toLowerCase().replace(/^www\./, "");
  if (!d) return false;
  return FREE_MAIL.has(d) || PROVIDER_ROOT.test(d) || ISP_SUFFIX.test(d);
}
/** ROUND 178.1: THE list is the table perfume.free_mail_domains (seeded from EXACT; the owner adds a domain without a deploy).
 *  An ingest loads it once and asks this test; the database's perfume.is_free_mail() reads the same table. */
export type FreeMailTest = (domain: string | null | undefined) => boolean;
/** ROUND 178.1: is this would-be company name just an address at a freemail domain, on a row with no own domain? Such a row is a
 *  PERSON, never a company — no ingest may create it (the database refuses it too: perfume.refuse_freemail_company). */
export function freemailNamed(name: string | null | undefined, domain: string | null | undefined, free: FreeMailTest = isFreeMail): boolean {
  const m = /^\s*[^@\s]+@([^@\s]+\.[^@\s]+)\s*$/.exec(String(name ?? ""));
  if (!m || !free(m[1])) return false;
  const d = String(domain ?? "").trim();
  return !d || free(d);
}
export async function loadFreeMail(c: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> }): Promise<FreeMailTest> {
  const rows = (await c.query(`SELECT domain FROM perfume.free_mail_domains`)).rows as Array<{ domain?: string }>;
  const table = new Set(rows.map((r) => String(r.domain ?? "").toLowerCase()).filter(Boolean));
  return (domain) => {
    const d = (domain ?? "").trim().toLowerCase().replace(/^www\./, "");
    return !!d && (table.has(d) || isFreeMail(d));
  };
}
/** The same list as an array, for SQL `<> ALL($1::text[])`. */
export const FREE_MAIL_LIST: readonly string[] = EXACT;
