/**
 * CONTACT MATCH ENGINE — PR-B: linking + scoring rules (ROUND 133.2, owner order 2026-12-13).
 *
 * Pure functions, no database. One fixed answer to "does this fact belong to this record?", so linking no longer
 * lives in a coder's head. Design: Contact Match Engine design (lead, 2026-12-13) — linking (section 4), scoring
 * (section 6: thresholds 80 / 50) and the 24 scenarios of section 11. Every scenario has a named test in
 * contact-match.rules.test.ts; scripts/verify-contact-match-rules.mjs fails if a scenario name goes missing.
 *
 * Nothing here writes a profile field. Runners submit candidates; this module scores them; the caller stores the
 * decision and the reason for applied, queued AND rejected candidates, so a candidate is never dropped silently.
 */

// ---------------------------------------------------------------------------------------------------- basics
const digits = (s: unknown): string => String(s ?? "").replace(/\D/g, "");
/** Last 10 digits (the same key as contacts.matcher phone10); null when the number has fewer than 10 digits. */
export const phone10 = (s: unknown): string | null => { const d = digits(s); return d.length >= 10 ? d.slice(-10) : null; };
const strip = (s: unknown): string => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
export const hostOf = (s: unknown): string | null => {
  const t = strip(s).replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0] ?? "";
  return t.includes(".") ? t : null;
};
export const domainOfEmail = (email: unknown): string | null => { const m = /@([^@\s]+)$/.exec(strip(email)); return m ? m[1]! : null; };

// ---------------------------------------------------------------------------------------------------- places
export type Place = { country: string | null; region: string | null };
const NO_PLACE: Place = { country: null, region: null };

/** NANP area code -> state. Puerto Rico is country US, region PR. Add codes here; never guess one. */
export const NANP_AREA: Readonly<Record<string, string>> = {
  "305": "FL", "786": "FL", "954": "FL", "754": "FL", "561": "FL", "407": "FL", "813": "FL", "727": "FL", "904": "FL",
  "908": "NJ", "732": "NJ", "201": "NJ", "973": "NJ", "551": "NJ", "862": "NJ", "609": "NJ", "856": "NJ",
  "212": "NY", "718": "NY", "917": "NY", "516": "NY", "631": "NY", "646": "NY", "347": "NY", "914": "NY",
  "213": "CA", "310": "CA", "323": "CA", "714": "CA", "619": "CA", "818": "CA", "626": "CA", "562": "CA",
  "956": "TX", "210": "TX", "713": "TX", "972": "TX", "214": "TX", "469": "TX", "915": "TX", "281": "TX", "832": "TX",
  "787": "PR", "939": "PR", "419": "OH", "216": "OH", "312": "IL", "773": "IL", "847": "IL", "404": "GA", "770": "GA",
};
/** Country calling codes the list actually contains. Longest prefix first. */
const CALLING: ReadonlyArray<[string, string]> = [["971", "AE"], ["852", "HK"], ["378", "SM"], ["52", "MX"], ["57", "CO"], ["34", "ES"], ["39", "IT"], ["7", "RU"]];

/** Place of a phone from its country code and, for North America, its area code. Unknown -> nulls, never a guess. */
export function placeOfPhone(phone: unknown): Place {
  const raw = String(phone ?? "").trim();
  const d = digits(raw);
  if (!d) return NO_PLACE;
  const intl = raw.startsWith("+") || raw.startsWith("00");
  const body = raw.startsWith("00") ? d.slice(2) : d;
  if (intl && !body.startsWith("1")) {
    for (const [code, country] of CALLING) if (body.startsWith(code)) return { country, region: null };
    return NO_PLACE;
  }
  const national = body.length === 11 && body.startsWith("1") ? body.slice(1) : body;
  if (national.length !== 10) return NO_PLACE;
  const st = NANP_AREA[national.slice(0, 3)];
  return st ? { country: "US", region: st } : NO_PLACE;
}

const COUNTRY: Readonly<Record<string, string>> = {
  us: "US", usa: "US", "u.s.": "US", "u.s.a.": "US", "united states": "US", "united states of america": "US", "estados unidos": "US",
  "puerto rico": "US", pr: "US", mx: "MX", mexico: "MX", co: "CO", colombia: "CO", ae: "AE", uae: "AE", "united arab emirates": "AE",
  es: "ES", spain: "ES", espana: "ES", sm: "SM", "san marino": "SM", ru: "RU", russia: "RU", "russian federation": "RU",
  hk: "HK", "hong kong": "HK", it: "IT", italy: "IT", italia: "IT", fr: "FR", france: "FR", de: "DE", germany: "DE", ca: "CA", canada: "CA",
};
const STATE: Readonly<Record<string, string>> = {
  florida: "FL", "new jersey": "NJ", "new york": "NY", california: "CA", texas: "TX", ohio: "OH", illinois: "IL", georgia: "GA", "puerto rico": "PR",
  fl: "FL", nj: "NJ", ny: "NY", ca: "CA", tx: "TX", oh: "OH", il: "IL", ga: "GA", pr: "PR",
};
/** Cities the leaked list keeps returning. A city not listed gives no region (unknown), never a wrong one. */
const CITY: Readonly<Record<string, Place>> = {
  miami: { country: "US", region: "FL" }, doral: { country: "US", region: "FL" }, hialeah: { country: "US", region: "FL" }, sunrise: { country: "US", region: "FL" },
  laredo: { country: "US", region: "TX" }, mcallen: { country: "US", region: "TX" }, "el paso": { country: "US", region: "TX" }, houston: { country: "US", region: "TX" }, dallas: { country: "US", region: "TX" },
  "new york": { country: "US", region: "NY" }, brooklyn: { country: "US", region: "NY" }, hicksville: { country: "US", region: "NY" }, "new hyde park": { country: "US", region: "NY" },
  "los angeles": { country: "US", region: "CA" }, "san diego": { country: "US", region: "CA" }, sandusky: { country: "US", region: "OH" }, edison: { country: "US", region: "NJ" }, "little ferry": { country: "US", region: "NJ" },
  "san juan": { country: "US", region: "PR" }, dubai: { country: "AE", region: null }, moscow: { country: "RU", region: null }, milan: { country: "IT", region: null }, milano: { country: "IT", region: null }, roma: { country: "IT", region: null },
};
const TLD: Readonly<Record<string, string>> = { mx: "MX", co: "CO", ae: "AE", es: "ES", sm: "SM", ru: "RU", hk: "HK", it: "IT", fr: "FR", de: "DE", us: "US", ca: "CA" };

export type Location = { address?: string | null; city?: string | null; state?: string | null; country?: string | null };
/** Place written in an address block. State or city can supply the country (a blank country is not "unknown"). */
export function placeOfLocation(l: Location | null | undefined): Place {
  if (!l) return NO_PLACE;
  const st = STATE[strip(l.state)] ?? null;
  const city = CITY[strip(l.city)] ?? null;
  const country = COUNTRY[strip(l.country)] ?? (st ? "US" : city?.country ?? null);
  const region = st ?? (city && (!country || city.country === country) ? city.region : null);
  return { country, region };
}

export type CompanyRecord = Location & { id?: string; name?: string | null; phones?: ReadonlyArray<string>; emails?: ReadonlyArray<string>; website?: string | null; handles?: ReadonlyArray<string> };
export type RecordPlace = Place & { from: "address" | "phone" | "tld" | "none" };

/** Record place = address/city/state/country on file, else the place of its phones, else the TLD of its domain. */
export function placeOfRecord(c: CompanyRecord): RecordPlace {
  const a = placeOfLocation(c);
  if (a.country || a.region) return { ...a, from: "address" };
  for (const p of c.phones ?? []) { const pl = placeOfPhone(p); if (pl.country) return { ...pl, from: "phone" }; }
  const hosts = [hostOf(c.website), ...(c.emails ?? []).map(domainOfEmail)].filter((h): h is string => !!h && !isProviderDomain(h));
  for (const h of hosts) { const cc = TLD[h.split(".").pop() ?? ""]; if (cc) return { country: cc, region: null, from: "tld" }; }
  return { ...NO_PLACE, from: "none" };
}

export type Agreement = "agree" | "disagree" | "unknown";
/** Two places agree when nothing known about them differs and at least one level is known on both sides. */
export function placesAgree(a: Place, b: Place): Agreement {
  if (a.country && b.country && a.country !== b.country) return "disagree";
  if (a.region && b.region && a.region !== b.region) return "disagree";
  if ((a.country && b.country) || (a.region && b.region)) return "agree";
  return "unknown";
}
const describePlace = (p: Place): string => [p.region, p.country].filter(Boolean).join(", ") || "unknown";

// ---------------------------------------------------------------------------------------------------- names
const PROVIDERS = new Set(["gmail", "googlemail", "yahoo", "ymail", "hotmail", "outlook", "live", "msn", "aol", "icloud", "me", "mac", "bellsouth", "swbell",
  "sbcglobal", "att", "verizon", "comcast", "cox", "optonline", "earthlink", "eim", "emirates", "planet", "prodigy", "rogers", "protonmail", "proton", "mail",
  "gmx", "yandex", "qq", "163", "126", "libero", "terra", "telmex", "infinitum", "une", "windstream", "charter", "roadrunner", "rr", "juno", "netzero"]);
/** Free-mail and access-provider domains. They can never name a company and can never group records. */
export function isProviderDomain(domain: unknown): boolean {
  const h = hostOf(String(domain ?? "").includes("@") ? domainOfEmail(domain) : domain) ?? strip(domain);
  const labels = h.split(".").filter(Boolean);
  if (!labels.length) return false;
  // Only the registrable label counts: gmail.com, mail.yahoo.com, yahoo.com.mx, eim.ae, prodigy.net.mx — never mail.acme.com.
  const n = labels.length;
  const twoPart = n >= 3 && ["com", "net", "co", "org"].includes(labels[n - 2]!) && labels[n - 1]!.length === 2;
  return PROVIDERS.has(n === 1 ? labels[0]! : twoPart ? labels[n - 3]! : labels[n - 2]!);
}
/** "Bellsouth", "Gmail", "Eim" as a company name: a provider, never a business. */
export const isProviderName = (name: unknown): boolean => { const t = strip(name).replace(/[^a-z0-9]+/g, " ").trim().split(" ")[0] ?? ""; return PROVIDERS.has(t) && strip(name).split(/\s+/).length <= 2; };

const LEGAL = new Set(["inc", "incorporated", "llc", "corp", "corporation", "co", "company", "ltd", "limited", "srl", "sa", "sas", "spa", "de", "cv", "rl", "gmbh", "lp", "the", "and", "y", "of"]);
const COMMON = new Set(["duty", "free", "perfume", "perfumeria", "parfum", "group", "trading", "international", "beauty", "cosmetic", "fragrance", "wholesale",
  "outlet", "store", "shop", "import", "export", "distributor", "usa", "global", "world", "scent"]);
const singular = (w: string): string => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
export const nameTokens = (name: unknown): string[] => strip(name).replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w && !LEGAL.has(w)).map(singular);
export const nameKey = (name: unknown): string => nameTokens(name).join(" ");
/** A name made only of trade words ("Duty Free Group", "Perfume Outlet"): it can never match on the name alone. */
export function isCommonWordName(name: unknown): boolean { const t = nameTokens(name); return t.length > 0 && t.every((w) => COMMON.has(w)); }
/** Common-word name, or a name whose distinctive part (its words that are not trade words) is shorter than 8 letters. */
export function isWeakName(name: unknown): boolean {
  const t = nameTokens(name);
  return isCommonWordName(name) || t.join(" ").length < 8 || t.filter((w) => !COMMON.has(w)).join("").length < 8;
}
type NameRelation = "equal" | "contains" | "none";
function nameRelation(a: unknown, b: unknown): NameRelation {
  const x = nameTokens(a), y = nameTokens(b);
  if (!x.length || !y.length) return "none";
  if (x.join(" ") === y.join(" ")) return "equal";
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  return s.every((w) => l.includes(w)) ? "contains" : "none";
}

// ---------------------------------------------------------------------------------------------------- scoring
export type SourceType = "own_site" | "own_social" | "tenant_page" | "registry" | "linkedin" | "owner_mail" | "owner_phone_card" | "owner_ruling"
  | "search_summary" | "directory" | "people_search" | "press" | "import" | "google_place" | "numbering_plan";
export const SOURCE_WEIGHT: Readonly<Record<SourceType, number>> = {
  own_site: 30, owner_mail: 30, owner_phone_card: 30, own_social: 25, registry: 25, tenant_page: 20, linkedin: 15, owner_ruling: 100,
  search_summary: 0, directory: 0, people_search: 0, press: 0, import: 0,
  // ROUND 162.3: a Google business listing never scores through scoreCandidate — googlePlaceVerdict() alone decides it.
  google_place: 0,
  // ROUND 180.3: the numbering plan says which country a number on file belongs to; it finds no new value and never scores.
  numbering_plan: 0,
};
/** Never evidence: they may only suggest where to look next. */
const NOT_EVIDENCE: ReadonlySet<SourceType> = new Set<SourceType>(["search_summary", "directory", "people_search", "press"]);
export const KEY_WEIGHT = { email_on_page: 60, company_domain: 55, phone_equal: 50, handle_or_host: 45, name_and_place: 35 } as const;
export const THRESHOLD = { apply: 80, queue: 50 } as const;
/** A page that prints mailboxes at this many different domains is a list of companies (a directory, an exhibitor index). */
export const MANY_COMPANIES_DOMAINS = 3;
const LINKEDIN_ROLE = /\b(sales|ventas|vendite|ventes|vertrieb|director|directora|direttore|directeur|president|presidente|owner|propietari[oa]|dueñ[oa]|founder|fundador|fundadora|manager|gerente|purchasing|compras|buyer|comprador|compradora|export|import|business development|ceo|managing)\b/i;
const FORMER = /\b(ex|former|formerly|previously|past|antes|anterior)\b|\b(19|20)\d{2}\s*[-–]\s*(19|20)\d{2}\b/i;

export type Candidate = {
  kind: "phone" | "address" | "city" | "state" | "country" | "website" | "facebook" | "instagram" | "linkedin" | "person_name" | "person_title" | "company_name" | "belongs_to_company";
  value: string;
  sourceType: SourceType;
  sourceUrl?: string | null;
  /** LEAD RULING 12-14-2026 (ROUND 148.2): the company's own email domain that answers with a redirect to the page's host
   *  ("dutyfreegroup.es" -> "wearedfgroup.com"). Set by the reader only after it has refused parking, sale, hosting-default,
   *  marketplace and social-home targets. It makes the page the company's own: key company_domain. */
  redirectedFrom?: string | null;
  /** LEAD RULING 12-14-2026 (ROUND 149.2): true when the printed line that holds a mailbox at the company's own domain also
   *  prints the company's name. Needed only on a page that lists many companies (3 or more different email domains). */
  mailboxRowNamesCompany?: boolean | null;
  /** What the saved page prints. */
  pageEmails?: ReadonlyArray<string>; pagePhones?: ReadonlyArray<string>; pageName?: string | null; pageHandle?: string | null;
  place?: Location | null;
  linkedin?: { headline: string; role?: string | null } | null;
  /** The value already on file for this field, if any, and where it came from. */
  onFile?: { value: string; sourceType: SourceType } | null;
};
export type Decision = "apply" | "queue" | "reject";
export type Score = { score: number; decision: Decision; reason: string; key: keyof typeof KEY_WEIGHT | "owner_ruling" | "none" };

const decide = (score: number): Decision => (score >= THRESHOLD.apply ? "apply" : score >= THRESHOLD.queue ? "queue" : "reject");
const sameValue = (kind: Candidate["kind"], a: string, b: string): boolean => (kind === "phone" ? phone10(a) !== null && phone10(a) === phone10(b) : strip(a) === strip(b));

/**
 * Does this candidate fact belong to this record? score = strongest identity key + source weight - conflicts.
 * >= 80 apply · 50-79 queue ("Needs your eye") · < 50 reject, kept with the reason.
 */
export function scoreCandidate(record: CompanyRecord, cand: Candidate): Score {
  if (cand.sourceType === "owner_ruling") return { score: 100, decision: "apply", reason: "owner ruling", key: "owner_ruling" };
  if (NOT_EVIDENCE.has(cand.sourceType)) return { score: 0, decision: "reject", reason: `not evidence: ${cand.sourceType} may only suggest where to look next`, key: "none" };

  const host = hostOf(cand.sourceUrl);
  const recEmails = (record.emails ?? []).map(strip);
  const recDomains = [...new Set(recEmails.map(domainOfEmail).filter((d): d is string => !!d))];
  const companyDomains = recDomains.filter((d) => !isProviderDomain(d));
  const pageEmails = (cand.pageEmails ?? []).map(strip);
  const recPhones = new Set((record.phones ?? []).map(phone10).filter(Boolean));
  const handles = new Set([...(record.handles ?? []).map(strip), hostOf(record.website)].filter(Boolean));

  if (host && isProviderDomain(host) && !recEmails.some((e) => pageEmails.includes(e)))
    return { score: 0, decision: "reject", reason: `provider domain cannot group: ${host}`, key: "none" };

  // The redirect counts only from a domain of the record's own emails, and only to another host.
  const from = cand.redirectedFrom ? hostOf(cand.redirectedFrom) : null;
  const redirectFrom = from && host && from !== host && companyDomains.includes(from) && !isProviderDomain(host) ? from : null;

  // LEAD RULING 12-14-2026 (ROUND 149.2): a mailbox at the company's own email domain printed on the page is an identity key
  // (weight company_domain). The domain is one of the record's email domains and never a free-mail / provider domain. A page that
  // lists many companies (3 or more different email domains) qualifies only when the row with that mailbox also prints the name.
  const pageDomains = new Set(pageEmails.map(domainOfEmail).filter((d): d is string => !!d));
  const ownMailboxDomain = companyDomains.find((d) => pageDomains.has(d)) ?? null;
  const mailboxKey = ownMailboxDomain !== null && (pageDomains.size < MANY_COMPANIES_DOMAINS || cand.mailboxRowNamesCompany === true);

  let key: Score["key"] = "none";
  if (recEmails.some((e) => pageEmails.includes(e))) key = "email_on_page";
  else if (host && companyDomains.includes(host)) key = "company_domain";
  else if (host && redirectFrom) key = "company_domain";
  else if (mailboxKey) key = "company_domain";
  else if ((cand.pagePhones ?? []).some((p) => recPhones.has(phone10(p)))) key = "phone_equal";
  else if ((host && handles.has(host)) || (cand.pageHandle && handles.has(strip(cand.pageHandle)))) key = "handle_or_host";

  const recPlace = placeOfRecord(record);
  const candPlace = cand.place ? placeOfLocation(cand.place) : cand.kind === "phone" ? placeOfPhone(cand.value) : NO_PLACE;
  const agreement = placesAgree(recPlace, candPlace);
  const rel = cand.pageName ? nameRelation(record.name, cand.pageName) : "none";

  if (key === "none") {
    if (rel !== "none" && agreement !== "agree" && (isCommonWordName(record.name) || isCommonWordName(cand.pageName)))
      return { score: 0, decision: "reject", reason: `common-word name: "${record.name}" cannot match "${cand.pageName}" without a location or key match`, key: "none" };
    if (rel === "contains") return { score: 0, decision: "reject", reason: `name differs: "${record.name}" is not "${cand.pageName}"`, key: "none" };
    if (rel === "equal" && agreement === "agree") key = "name_and_place";
  }

  let score = (key === "none" ? 0 : KEY_WEIGHT[key as keyof typeof KEY_WEIGHT]) + SOURCE_WEIGHT[cand.sourceType];
  const notes: string[] = [key === "none" ? "no identity key" : key.replace(/_/g, " "), cand.sourceType.replace(/_/g, " ")];
  if (redirectFrom && key === "company_domain" && !companyDomains.includes(host!)) notes.push(`${redirectFrom} redirects to ${host}`);
  else if (mailboxKey && key === "company_domain" && !(host && companyDomains.includes(host))) notes.push(`the page prints a mailbox at ${ownMailboxDomain}`);

  const strongKey = key === "email_on_page" || key === "company_domain";
  if (agreement === "disagree" && !strongKey) {
    score -= 60;
    const level = recPlace.country && candPlace.country && recPlace.country !== candPlace.country ? "country" : "region";
    const reason = `${level} mismatch: record ${describePlace(recPlace)}, candidate ${describePlace(candPlace)}`;
    return { score: Math.max(0, score), decision: "reject", reason, key };
  }
  if (cand.onFile && !sameValue(cand.kind, cand.onFile.value, cand.value) && SOURCE_WEIGHT[cand.onFile.sourceType] >= SOURCE_WEIGHT[cand.sourceType]) {
    score -= 30; notes.push(`different value on file from ${cand.onFile.sourceType.replace(/_/g, " ")}`);
  }
  if (cand.sourceType === "linkedin" && cand.linkedin) {
    const head = cand.linkedin.headline;
    if (FORMER.test(head)) return { score: 0, decision: "reject", reason: "former employee: not added", key };
    const named = nameRelation(record.name, head) !== "none" || nameTokens(record.name).every((w) => nameTokens(head).includes(w));
    const role = LINKEDIN_ROLE.test(`${cand.linkedin.role ?? ""} ${head}`);
    // A blank country on the record is NOT a refusal: the record's place then comes from its phones (Avado rule).
    if (!named) return { score: 0, decision: "reject", reason: "LinkedIn headline does not name the company", key };
    if (role && agreement === "agree") {
      // F2 (lead review 2026-12-14): a name that is common words, or whose distinctive part is shorter than 8 letters
      // ("Duty Free Group", "Perfume World", "Alex Perfumes"), is shared by many companies in one country. It applies
      // only with region agreement (state / city) or a key match; country-only agreement goes to the queue.
      const regionAgrees = recPlace.region !== null && recPlace.region === candPlace.region;
      const keyMatch = key === "email_on_page" || key === "company_domain" || key === "phone_equal";
      if (!isWeakName(record.name) || regionAgrees || keyMatch) { score = Math.max(score, KEY_WEIGHT.name_and_place + SOURCE_WEIGHT.linkedin + 30); notes.push("headline names the company, role and place agree"); }
      else { score = KEY_WEIGHT.name_and_place + SOURCE_WEIGHT.linkedin + 15; notes.push("common or short name with country-only agreement: needs your eye"); }
    }
  }
  score = Math.max(0, Math.min(100, score));
  const decision = decide(score);
  return { score, decision, reason: notes.join(" + "), key };
}

/** Changing a rule re-scores the whole ledger, so a candidate refused by an older, stricter rule is recovered. */
export const rescoreAll = (record: CompanyRecord, candidates: ReadonlyArray<Candidate>): Score[] => candidates.map((c) => scoreCandidate(record, c));

// ---------------------------------------------------------------------------------------------------- sources
/** Two sources disagree: the stronger source wins; the loser stays in the ledger with the reason. */
export function rankSources<T extends { value: string; sourceType: SourceType }>(a: T, b: T): { winner: T; loser: T; reason: string } {
  const [winner, loser] = SOURCE_WEIGHT[b.sourceType] > SOURCE_WEIGHT[a.sourceType] ? [b, a] : [a, b];
  return { winner, loser, reason: `superseded: ${winner.sourceType.replace(/_/g, " ")} outranks ${loser.sourceType.replace(/_/g, " ")}` };
}
/** A wrong automatic write lowers the weight of the source that produced it (never below zero). */
export const adjustSourceWeight = (weight: number, wrongWrites: number): number => Math.max(0, weight - 5 * wrongWrites);
/** Every write carries its previous value, so it can be undone. */
export type FieldWrite = { field: string; value: string; previous: string | null; sourceType: SourceType };
export const undoWrite = (w: FieldWrite): { field: string; value: string | null; reason: string } => ({ field: w.field, value: w.previous, reason: `undo of ${w.sourceType.replace(/_/g, " ")} write` });

// ---------------------------------------------------------------------------------------------------- people
const MAILBOX: Readonly<Record<string, string>> = {
  info: "general", contact: "general", contacto: "general", hello: "general", office: "general", admin: "general", mail: "general",
  sales: "sales", ventas: "sales", orders: "sales", pedidos: "sales", wholesale: "sales", export: "sales",
  accounting: "accounting", accounts: "accounting", billing: "accounting", ar: "accounting", ap: "accounting", contabilidad: "accounting", facturacion: "accounting",
  purchasing: "purchasing", compras: "purchasing", support: "support", service: "support", customerservice: "support", marketing: "marketing", hr: "hr", noreply: "system",
};
/** info@ / sales@ / accounting@ are mailboxes with a department, never a named person. */
export function mailboxOf(email: unknown): string | null { const local = strip(email).split("@")[0]?.replace(/[^a-z]/g, "") ?? ""; return MAILBOX[local] ?? null; }

export type PersonEmail = { email: string; firstSeen?: string | null; lastSeen?: string | null };
export type PersonInput = { name?: string | null; emails?: ReadonlyArray<PersonEmail | string>; phones?: ReadonlyArray<string>; place?: Location | null };
export type CompanyInput = CompanyRecord & { id: string; domains?: ReadonlyArray<string>; contacts?: ReadonlyArray<{ name?: string | null; phones?: ReadonlyArray<string>; place?: Location | null }>; personNamed?: boolean };
export type PersonLink = { companyId: string; via: "company email" | "shared phone" | "full name + place"; email: string | null; lastSeen: string | null; status: "current" | "former" };
export type PersonResult = { kind: "person" | "mailbox"; department: string | null; links: PersonLink[]; mergeAway: string[]; reason: string };

/**
 * Which companies does this person belong to?
 * - a company-domain email -> that company; several companies only with a different company email in each;
 * - free mail + (shared phone | full name + place) with a contact of a real company -> moved there, and the
 *   person-named "company" is merged away;
 * - the link seen last is "current", older ones "former".
 */
export function personBelongs(person: PersonInput, companies: ReadonlyArray<CompanyInput>): PersonResult {
  const emails: PersonEmail[] = (person.emails ?? []).map((e) => (typeof e === "string" ? { email: e } : e));
  if (emails.length && emails.every((e) => mailboxOf(e.email)) && !nameTokens(person.name).length)
    return { kind: "mailbox", department: mailboxOf(emails[0]!.email), links: [], mergeAway: [], reason: "mailbox, not a person" };

  const links: PersonLink[] = [];
  const real = companies.filter((c) => !c.personNamed && !isProviderName(c.name));
  const domainsOf = (c: CompanyInput): string[] => [...(c.domains ?? []), hostOf(c.website) ?? "", ...(c.emails ?? []).map((e) => domainOfEmail(e) ?? "")].map(strip).filter((d) => d && !isProviderDomain(d));
  for (const e of emails) {
    const d = domainOfEmail(e.email);
    if (!d || isProviderDomain(d)) continue;
    for (const c of real) if (domainsOf(c).includes(d) && !links.some((l) => l.companyId === c.id))
      links.push({ companyId: c.id, via: "company email", email: strip(e.email), lastSeen: e.lastSeen ?? e.firstSeen ?? null, status: "former" });
  }
  if (!links.length) {
    const mine = new Set((person.phones ?? []).map(phone10).filter(Boolean));
    const myName = nameKey(person.name), myPlace = placeOfLocation(person.place);
    for (const c of real) for (const k of c.contacts ?? []) {
      if (links.some((l) => l.companyId === c.id)) break;
      const lastSeen = emails.map((e) => e.lastSeen ?? e.firstSeen ?? "").sort().pop() || null;
      if ((k.phones ?? []).some((p) => mine.has(phone10(p)))) links.push({ companyId: c.id, via: "shared phone", email: null, lastSeen, status: "former" });
      else if (myName && myName.includes(" ") && nameKey(k.name) === myName && placesAgree(myPlace, placeOfLocation(k.place ?? c)) === "agree")
        links.push({ companyId: c.id, via: "full name + place", email: null, lastSeen, status: "former" });
    }
  }
  if (links.length) {
    const newest = [...links].sort((a, b) => String(a.lastSeen ?? "").localeCompare(String(b.lastSeen ?? ""))).pop()!;
    const dated = links.some((l) => l.lastSeen);
    for (const l of links) l.status = !dated || l === newest ? "current" : "former";
  }
  const myKey = nameKey(person.name);
  // F1 (lead review 2026-12-14): a company is merged away only when it is person-named AND named after THIS person,
  // or when it holds nothing but this person's emails. A company named after another person is never touched.
  const myEmails = new Set(emails.map((e) => strip(e.email)));
  const onlyMine = (c: CompanyInput): boolean => { const ce = (c.emails ?? []).map(strip); return ce.length > 0 && ce.every((e) => myEmails.has(e)); };
  const mergeAway = links.length
    ? companies.filter((c) => !links.some((l) => l.companyId === c.id) && ((c.personNamed === true && myKey !== "" && nameKey(c.name) === myKey) || onlyMine(c))).map((c) => c.id)
    : [];
  return { kind: "person", department: null, links, mergeAway, reason: links.length ? links.map((l) => `${l.companyId}: ${l.via}`).join("; ") : "no company link: stays as is" };
}

// ---------------------------------------------------------------------------------------------------- records
export type SplitProposal = { split: boolean; reason: string; groups: string[][] };
/** One record holding two companies: two company domains, two countries, or a provider used as the grouping key. */
export function proposeSplit(record: CompanyRecord): SplitProposal {
  const emails = [...new Set((record.emails ?? []).map(strip))];
  const byDomain = new Map<string, string[]>();
  for (const e of emails) { const d = domainOfEmail(e) ?? ""; byDomain.set(d, [...(byDomain.get(d) ?? []), e]); }
  const company = [...byDomain.keys()].filter((d) => d && !isProviderDomain(d));
  if (isProviderName(record.name) || (!company.length && emails.length > 1 && [...byDomain.keys()].every((d) => isProviderDomain(d)) && isProviderDomain(`${strip(record.name)}.com`)))
    return { split: emails.length > 1, reason: `provider grouping: "${record.name}" is an email provider, not a company`, groups: emails.map((e) => [e]) };
  if (company.length > 1) return { split: true, reason: `two company domains in one record: ${company.join(", ")}`, groups: company.map((d) => byDomain.get(d)!) };
  const countries = [...new Set((record.phones ?? []).map((p) => placeOfPhone(p).country).filter(Boolean))];
  if (countries.length > 1) return { split: true, reason: `two countries in one record: ${countries.join(", ")}`, groups: [] };
  return { split: false, reason: "one company", groups: [emails] };
}

export type Relation = { action: "merge" | "related" | "none"; reason: string; survivor?: string };
type Mergeable = CompanyRecord & { id: string; historyCount?: number; registryId?: string | null };
/** Several records, one company -> merge (more history survives). A shared office line alone -> related, not merged. */
export function relateRecords(a: Mergeable, b: Mergeable): Relation {
  const survivor = (b.historyCount ?? 0) > (a.historyCount ?? 0) ? b.id : a.id;
  const dom = (c: Mergeable) => new Set([hostOf(c.website), ...(c.emails ?? []).map(domainOfEmail)].filter((d): d is string => !!d && !isProviderDomain(d)));
  const da = dom(a), db = dom(b);
  if (a.registryId && a.registryId === b.registryId) return { action: "merge", reason: "same registry entity", survivor };
  if ([...da].some((d) => db.has(d))) return { action: "merge", reason: "equal domain", survivor };
  const ha = new Set((a.handles ?? []).map(strip));
  if ((b.handles ?? []).some((h) => ha.has(strip(h)))) return { action: "merge", reason: "equal handle", survivor };
  const sameName = nameKey(a.name) !== "" && nameKey(a.name) === nameKey(b.name);
  const pa = new Set((a.phones ?? []).map(phone10).filter(Boolean));
  const sharedPhone = (b.phones ?? []).some((p) => pa.has(phone10(p)));
  if (sharedPhone && sameName) return { action: "merge", reason: "equal phone and name", survivor };
  if (sharedPhone) return { action: "related", reason: "shared office line: related companies until a registry or site proves one entity" };
  if (sameName && !isCommonWordName(a.name) && placesAgree(placeOfRecord(a), placeOfRecord(b)) === "agree") return { action: "merge", reason: "equal name and place", survivor };
  return { action: "none", reason: "no shared key" };
}

// ROUND 159.2 (owner order 2026-12-14) — a phone card is linked by its NAME: "Edge-Manoj" → Edge Perfume (Manoj).
const CARD_GENERIC = new Set([...COMMON, ...LEGAL, "center", "centro", "perfumes", "perfumerias", "fragancia", "fragancias", "cosmeticos", "cosmetics", "tienda",
  "comercial", "comercializadora", "distribuidora", "importadora", "exportadora", "servicios", "service", "services", "grupo", "casa", "oficina", "office", "home",
  "mobile", "movil", "cell", "celular", "work", "trabajo", "nuevo", "nueva", "main", "sales", "ventas", "store", "plaza", "mall", "city", "america", "mexico",
  "laredo", "miami", "york", "texas", "china", "india", "dubai", "panama"]);
const cardWords = (s: unknown): string[] => strip(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean);
export type CardCompany = { id: string; name?: string | null; people?: ReadonlyArray<string | null | undefined> };
export type CardLink = { tier: 1 | 2 | null; companyId: string | null; companyWord: string | null; personWord: string | null; reason: string };
/**
 * Tier 1 (linked): the card name carries a word of the company's name (4 or more letters, not a generic word) AND a word
 * equal to a word of a person's name on that company. Tier 2 (queued, never automatic): the company word only, and exactly
 * one live company carries it. A card that fits two companies on the same tier is linked to neither.
 * A company word that is also a word of people's names on OTHER companies ("Daniel", "Flores": a company named after a
 * person) is weak: with a person match it is queued (tier 2), without one it links nothing.
 */
const generic = (w: string): boolean => CARD_GENERIC.has(w) || CARD_GENERIC.has(singular(w));
const ownWords = (c: CardCompany): string[] => cardWords(c.name);
const peopleWords = (c: CardCompany): string[] => { const own = ownWords(c); return (c.people ?? []).flatMap((p) => cardWords(p)).filter((w) => w.length >= 3 && !generic(w) && !own.includes(w)); };
/** Words of people's names over all companies (a company's own name words are not counted for its own people). */
export const cardPersonWords = (companies: ReadonlyArray<CardCompany>): Set<string> => new Set(companies.flatMap(peopleWords));
export function linkCardByName(cardName: unknown, companies: ReadonlyArray<CardCompany>, personWords: ReadonlySet<string> = cardPersonWords(companies)): CardLink {
  const card = new Set(cardWords(cardName));
  const none = (reason: string): CardLink => ({ tier: null, companyId: null, companyWord: null, personWord: null, reason });
  const withWord: { c: CardCompany; word: string; person: string | null; weak: boolean }[] = [];
  for (const c of companies) {
    const word = ownWords(c).find((w) => w.length >= 4 && !/^\d+$/.test(w) && !generic(w) && card.has(w));
    if (!word) continue;
    const people = new Set(peopleWords(c));
    withWord.push({ c, word, person: [...card].find((w) => w !== word && people.has(w)) ?? null, weak: personWords.has(word) });
  }
  const t1 = withWord.filter((x) => x.person);
  if (t1.length > 1) return none(`fits ${t1.length} companies by company word + person: linked to none`);
  if (t1.length === 1) {
    const x = t1[0]!;
    if (x.weak) return { tier: 2, companyId: x.c.id, companyWord: x.word, personWord: x.person, reason: `card name carries "${x.word}" and "${x.person}", a person on that company, but "${x.word}" is also a person's name elsewhere: queued for review` };
    return { tier: 1, companyId: x.c.id, companyWord: x.word, personWord: x.person, reason: `card name carries the company word "${x.word}" and "${x.person}", a person on that company` };
  }
  const strong = withWord.filter((x) => !x.weak);
  if (withWord.length === 1 && strong.length === 1) { const x = strong[0]!; return { tier: 2, companyId: x.c.id, companyWord: x.word, personWord: null, reason: `card name carries "${x.word}", a word of exactly one live company: queued for review` }; }
  if (withWord.length && !strong.length) return none("the only company word in the card name is a person's name: linked to none");
  return none(withWord.length ? `the company word fits ${withWord.length} companies: linked to none` : "no company word in the card name");
}
/** The same rule over a list of cards in one call (the bridge sends the company list once). */
export function linkCardsByName(cardNames: ReadonlyArray<unknown>, companies: ReadonlyArray<CardCompany>): CardLink[] {
  const personWords = cardPersonWords(companies);
  return cardNames.map((n) => linkCardByName(n, companies, personWords));
}

/** A phone card mixing two companies: each number is placed on its own; the card goes to the company holding most. */
export function assignPhoneCard(cardPhones: ReadonlyArray<string>, companies: ReadonlyArray<CompanyInput>): { companyId: string | null; flagged: string[]; reason: string } {
  const votes = new Map<string, string[]>();
  for (const p of cardPhones) {
    const k = phone10(p), pl = placeOfPhone(p);
    const exact = companies.find((c) => (c.phones ?? []).some((x) => phone10(x) === k));
    const byPlace = exact ?? companies.find((c) => placesAgree(placeOfRecord(c), pl) === "agree" && pl.region !== null);
    if (byPlace) votes.set(byPlace.id, [...(votes.get(byPlace.id) ?? []), p]);
  }
  const best = [...votes.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  if (!best) return { companyId: null, flagged: [...cardPhones], reason: "no number of this card matches a company" };
  const flagged = cardPhones.filter((p) => !best[1].includes(p));
  return { companyId: best[0], flagged, reason: `${best[1].length} of ${cardPhones.length} numbers belong to ${best[0]}; ${flagged.length} flagged, not copied` };
}

export type StoreLocation = { id: string; phones?: ReadonlyArray<string> } & Location;
/** A chain is one company with locations; a store contact attaches to its location. */
export function attachToLocation(locations: ReadonlyArray<StoreLocation>, contact: { phones?: ReadonlyArray<string>; place?: Location | null }): string | null {
  const mine = new Set((contact.phones ?? []).map(phone10).filter(Boolean));
  const byPhone = locations.find((l) => (l.phones ?? []).some((p) => mine.has(phone10(p))));
  if (byPhone) return byPhone.id;
  const city = strip(contact.place?.city);
  const byCity = city ? locations.filter((l) => strip(l.city) === city) : [];
  if (byCity.length === 1) return byCity[0]!.id;
  const pl = placeOfLocation(contact.place);
  const byRegion = pl.region ? locations.filter((l) => placeOfLocation(l).region === pl.region) : [];
  return byRegion.length === 1 ? byRegion[0]!.id : null;
}

// ---------------------------------------------------------------------------------------------------- evidence
const TLD_FIX: Readonly<Record<string, string>> = { con: "com", cmo: "com", ocm: "com", comm: "com", vom: "com", cim: "com", ne: "net", nte: "net", ogr: "org" };
function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
}
/** An email with a typo (.con, proo/pro, sbcglobel) links to the valid address; the bad one is not researched. */
export function linkTypoEmail(bad: string, known: ReadonlyArray<string>): { linkedTo: string | null; undeliverable: boolean; reason: string } {
  const b = strip(bad), [local, dom = ""] = b.split("@");
  const parts = dom.split("."), tld = parts.pop() ?? "";
  const fixed = TLD_FIX[tld] ? `${local}@${[...parts, TLD_FIX[tld]].join(".")}` : b;
  const pool = known.map(strip).filter((k) => k !== b);
  const exact = pool.find((k) => k === fixed);
  if (exact) return { linkedTo: exact, undeliverable: true, reason: `typo in the ending: .${tld}` };
  const near = pool.find((k) => { const [kl, kd = ""] = k.split("@"); return (kl === local && editDistance(kd, fixed.split("@")[1] ?? "") === 1) || (kd === fixed.split("@")[1] && kl !== undefined && editDistance(kl, local ?? "") === 1); });
  if (near) return { linkedTo: near, undeliverable: true, reason: "one letter away from a valid address" };
  return { linkedTo: null, undeliverable: Boolean(TLD_FIX[tld]), reason: TLD_FIX[tld] ? `invalid ending .${tld}, no valid address on file` : "no near match" };
}

/**
 * ROUND 138.2 — is a found value the SAME as the value on file? An equal value is a confirmation ("confirms the value on
 * file"): it goes to the ledger and is never shown to the owner as a question. Only a different value is a question.
 *   phone   — the last 10 digits are equal;
 *   website / facebook / instagram — the host is equal (website), or host + path (social), without scheme, "www." or a final "/";
 *   text    — equal without case, accents, spaces and punctuation; "St." = "Street", "Ste" = "Suite", "#" ignored;
 *   address — also equal when one is the other followed by more of the line (street on the page, full line on file).
 */
const ADDRESS_WORDS: Readonly<Record<string, string>> = {
  st: "street", str: "street", ave: "avenue", av: "avenue", avda: "avenue", avenida: "avenue", rd: "road", blvd: "boulevard", dr: "drive", ln: "lane", ct: "court", pl: "place",
  hwy: "highway", pkwy: "parkway", ste: "suite", fl: "floor", flr: "floor", apt: "apartment", n: "north", s: "south", e: "east", w: "west", ne: "northeast", nw: "northwest", se: "southeast",
  sw: "southwest", no: "number", num: "number", nte: "norte", ote: "oriente", pte: "poniente", col: "colonia",
};
const COUNTRY_NAMES: Readonly<Record<string, string>> = {
  us: "united states", usa: "united states", "u s a": "united states", "u s": "united states", "united states of america": "united states", "estados unidos": "united states", eeuu: "united states",
  mx: "mexico", mex: "mexico", do: "dominican republic", "republica dominicana": "dominican republic", pa: "panama", co: "colombia", ve: "venezuela", pe: "peru", cl: "chile",
  ar: "argentina", br: "brazil", brasil: "brazil", py: "paraguay", uy: "uruguay", ec: "ecuador", gt: "guatemala", pr: "puerto rico", ca: "canada", gb: "united kingdom", uk: "united kingdom",
  "great britain": "united kingdom", england: "united kingdom", es: "spain", espana: "spain", it: "italy", italia: "italy", fr: "france", de: "germany", deutschland: "germany",
  nl: "netherlands", "the netherlands": "netherlands", holland: "netherlands", ae: "united arab emirates", uae: "united arab emirates", cn: "china", hk: "hong kong", tr: "turkey", turkiye: "turkey",
};
/** ROUND 179.10: a US state by name and by code is one state ("California" found, "CA" on file). The same table as us_address.py
 *  (guard: verify-address-state-case-insensitive). */
const US_STATE_CODES: Readonly<Record<string, string>> = {
  alabama: "al", alaska: "ak", arizona: "az", arkansas: "ar", california: "ca", colorado: "co", connecticut: "ct", delaware: "de",
  "district of columbia": "dc", florida: "fl", georgia: "ga", hawaii: "hi", idaho: "id", illinois: "il", indiana: "in", iowa: "ia",
  kansas: "ks", kentucky: "ky", louisiana: "la", maine: "me", maryland: "md", massachusetts: "ma", michigan: "mi", minnesota: "mn",
  mississippi: "ms", missouri: "mo", montana: "mt", nebraska: "ne", nevada: "nv", "new hampshire": "nh", "new jersey": "nj", "new mexico": "nm",
  "new york": "ny", "north carolina": "nc", "north dakota": "nd", ohio: "oh", oklahoma: "ok", oregon: "or", pennsylvania: "pa", "rhode island": "ri",
  "south carolina": "sc", "south dakota": "sd", tennessee: "tn", texas: "tx", utah: "ut", vermont: "vt", virginia: "va", washington: "wa",
  "west virginia": "wv", wisconsin: "wi", wyoming: "wy",
};
const UNIT_WORDS = new Set(["suite", "unit", "apartment", "local", "piso", "floor", "bldg", "building", "int", "interior"]);
const STREET_TYPES = new Set(["street", "avenue", "road", "boulevard", "drive", "lane", "court", "place", "highway", "parkway", "way", "plaza", "terrace", "trail"]);
const fieldTokens = (v: unknown, address: boolean): string[] =>
  strip(v).replace(/[.,;:()'"\/\-–—_]+/g, " ").replace(/#/g, address ? " # " : " ").split(/\s+/).filter(Boolean)
    .map((t) => (address ? (ADDRESS_WORDS[t] ?? t).replace(/^(\d+)(st|nd|rd|th)$/, "$1") : t));
/** Street part and unit of an address: "320 roebling street # 111" -> street "320 roebling street", unit "111". */
function addressParts(tokens: string[]): { street: string[]; unit: string | null } {
  const u = tokens.findIndex((t) => t === "#" || UNIT_WORDS.has(t));
  if (u < 0) return { street: tokens, unit: null };
  const next = tokens[u + 1] ?? null;
  return { street: [...tokens.slice(0, u), ...tokens.slice(u + (next ? 2 : 1))], unit: next };
}
const containsRun = (long: string[], short: string[]): boolean =>
  short.length > 0 && long.some((_, i) => i + short.length <= long.length && short.every((t, k) => long[i + k] === t));
/**
 * Two printed phones are the same number when the last 10 digits agree, or when one is the other written without its
 * country code: "+31 (0) 649990979" = "+31649990979", "+34 938 939 609" = "938 93 96 09", "+595 61 501 108" = "(061) 501 108",
 * "305-633-6650 ext. 12" = "(305) 633-6650". An extension, a trunk "(0)", a leading "00" / "+" and leading zeros are not
 * part of the number. The short form must keep 8 digits (7 when the long form only adds a "+" country code of 1-3 digits).
 */
function samePhone(a: unknown, b: unknown): boolean {
  const core = (v: unknown) => {
    const raw = String(v ?? "").replace(/\b(?:ext\.?|extension|x)\s*\d{1,6}\s*$/i, "").replace(/\(0\)/g, "");
    return { plus: /^\s*\(?\s*(\+|00)/.test(raw), d: digits(raw).replace(/^0+/, "") };
  };
  const x = core(a), y = core(b);
  if (x.d.length >= 10 && y.d.length >= 10 && x.d.slice(-10) === y.d.slice(-10)) return true;
  const [short, long] = x.d.length <= y.d.length ? [x, y] : [y, x];
  if (short.d.length < 7 || !long.d.endsWith(short.d)) return false;
  const added = long.d.length - short.d.length;
  if (added === 0) return true;
  return long.plus && added <= 3 && (short.d.length >= 8 || !short.plus);
}
export function sameFieldValue(kind: Candidate["kind"], a: unknown, b: unknown): boolean {
  if (a == null || b == null || !strip(a) || !strip(b)) return false;
  if (kind === "phone") return samePhone(a, b);
  if (kind === "website") {
    const x = hostOf(a), y = hostOf(b);
    // megastore.perfumeland.com is the same site as perfumeland.com: one host is a sub-domain of the other.
    return x !== null && y !== null && (x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`));
  }
  if (kind === "facebook" || kind === "instagram" || kind === "linkedin") {
    const path = (v: unknown) => strip(v).replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
    return path(a) === path(b);
  }
  if (kind !== "address") {
    const x = fieldTokens(a, false).join(" "), y = fieldTokens(b, false).join(" ");
    if (!x || !y) return false;
    if (kind === "state") return (US_STATE_CODES[x] ?? x) === (US_STATE_CODES[y] ?? y);
    return kind === "country" ? (COUNTRY_NAMES[x] ?? x) === (COUNTRY_NAMES[y] ?? y) : x === y;
  }
  const x = addressParts(fieldTokens(a, true)), y = addressParts(fieldTokens(b, true));
  if (!x.street.length || !y.street.length) return false;
  if (x.unit && y.unit && x.unit !== y.unit) return false; // two suites of one building are two businesses
  const [short, long] = x.street.length <= y.street.length ? [x.street, y.street] : [y.street, x.street];
  if (short.join(" ") === long.join(" ")) return true;
  // The street found on a page against the full line on file: the same run of words, starting at the house number.
  let core = short;
  const cut = short.findIndex((t) => STREET_TYPES.has(t));
  if (cut > 0 && /^\d/.test(short[0]!)) core = short.slice(0, cut + 1); // "3690 nw 62 street miami" -> "3690 nw 62 street"
  return core.length >= 2 && /^\d/.test(core[0]!) && containsRun(long, core);
}

/**
 * ROUND 167.1 (owner 12-14: "732-515-9357" was queued against "+1 (732) 515-9357"): is a found value one of the values on file,
 * written another way? Phone: last 10 digits. Address parts: lower-case, accents and punctuation out, street/st, avenue/ave,
 * road/rd, suite/ste, blvd, drive/dr, floor/fl, unit normalised. Website: host only. Names: accent- and case-blind.
 * Same -> it is never a question for the owner: the ledger records it as a confirmation. A DIFFERENT value stays a question.
 */
export function sameAsOnFile(kind: string, value: unknown, onFile: ReadonlyArray<unknown>): boolean {
  return onFile.some((v) => v != null && String(v).trim() !== "" && sameFieldValue(kind as Candidate["kind"], value, v));
}

// ------------------------------------------------------------------ the owner's queue holds only questions (ROUND 145.2)
/** What happens to a queued value: it stays a question (queued), it is not one (rejected), or it only confirms (applied — ledger only). */
export type QueueVerdict = { decision: "queued" | "rejected" | "applied"; reason: string; rule: string };
const noPlace = (name: unknown): string => String(name ?? "").replace(/\([^()]*\)/g, " ");
const looksLikeHost = (v: string): boolean => /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/\S*)?$/i.test(v.trim());
const startsWithRun = (long: string[], short: string[]): boolean => short.length > 0 && short.every((w, i) => long[i] === w);

/**
 * R1 — a company name found against the name on file. A host, an email, a part of the name on file, or the same name without its
 * punctuation / legal suffix / parenthesised place is not a question: the name on file is the more specific one. A longer name that
 * contains the whole name on file is one ("fuller legal name found"). Anything else stays the question it was.
 */
export function nameQuestion(found: unknown, onFile: unknown): QueueVerdict {
  const f = String(found ?? "").trim(), o = String(onFile ?? "").trim();
  const different = `found ${f}; on file ${o}`.slice(0, 1500);
  if (!f || !o) return { decision: "queued", reason: different, rule: "name:blank" };
  const specific = (rule: string): QueueVerdict => ({ decision: "rejected", reason: "name on file is more specific", rule });
  if (f.includes("@")) return specific("name:email");
  if (looksLikeHost(f)) return specific("name:host");
  const a = nameTokens(noPlace(f)), b = nameTokens(noPlace(o));
  if (!a.length || !b.length) return { decision: "queued", reason: different, rule: "name:different" };
  if (a.join(" ") === b.join(" ")) return specific("name:equal");
  if (a.join("") === b.join("")) {
    // The same letters, spaced differently ("MinMaxDeals" / "Min Max Deals"). The one written as more words is the readable one.
    if (b.length >= a.length) return specific("name:equal-unspaced");
    return { decision: "queued", reason: `same name, written as separate words: ${f}`.slice(0, 1500), rule: "name:spaced" };
  }
  if (containsRun(b, a)) return specific(startsWithRun(b, a) ? "name:prefix" : "name:substring");
  if (containsRun(a, b)) return { decision: "queued", reason: `fuller legal name found: ${f}`.slice(0, 1500), rule: "name:fuller" };
  return { decision: "queued", reason: different, rule: "name:different" };
}

const OWN_PAGE_SOURCES: ReadonlySet<string> = new Set(["own_site", "own_social", "registry"]);

/* ------------------------------------------------------------------ *
 * R0 — DOES THIS PAGE BELONG TO THIS COMPANY?
 *
 * Owner finding 2026-12-17: "when you did the research you added the wrong data to the profile."
 * Miami Perfume (contact_code 30140) carries website bestperfumesmiami.com, which is a DIFFERENT
 * company already in the book — Best Perfumes Miami (10675). The own_site lane read that site and
 * wrote its zip 33142 and its address 2410 NW 20th St onto Miami Perfume as "own_site" evidence.
 *
 * The lane trusts the `website` field. When that field is wrong it reads another company's site,
 * and every value it finds is attributed to the wrong profile. `valueInEvidence` cannot catch it:
 * the value IS on the page — it is simply somebody else's page.
 *
 * Ownership is proven two ways and no others:
 *   1. the page's domain is a domain the company already owns (one of its own e-mail domains), or
 *   2. the company's own name is printed on the page.
 * Anything else is not proof, and an own_site/own_social value from such a page is QUEUED,
 * never applied.
 * ------------------------------------------------------------------ */

const FREE_MAIL: ReadonlySet<string> = new Set(["gmail.com", "hotmail.com", "hotmail.es", "yahoo.com", "yahoo.com.mx", "yahoo.ca",
  "outlook.com", "live.com", "msn.com", "aol.com", "icloud.com", "me.com", "mac.com", "prodigy.net.mx", "comcast.net", "att.net",
  "sbcglobal.net", "bellsouth.net", "verizon.net", "mail.com", "gmx.com", "protonmail.com", "proton.me", "yandex.com", "qq.com", "163.com"]);

/** The registrable part of a host: "www.shop.acme.co" -> "acme.co". Empty when it cannot be read. */
export function coreDomain(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  let host = raw;
  const m = raw.match(/^[a-z][a-z0-9+.-]*:\/\//i);
  if (m) { try { host = new URL(raw).hostname; } catch { return ""; } }
  else if (raw.includes("@")) host = raw.slice(raw.lastIndexOf("@") + 1);
  else host = raw.split("/")[0];
  host = host.trim().toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  if (!host || !host.includes(".") || /\s/.test(host)) return "";
  const parts = host.split(".").filter(Boolean);
  if (parts.length < 2) return "";
  const SECOND = new Set(["com", "co", "net", "org", "gob", "gov", "edu", "ac"]);
  if (parts.length >= 3 && SECOND.has(parts[parts.length - 2])) return parts.slice(-3).join(".");
  return parts.slice(-2).join(".");
}

/** The company's own domains, taken from its e-mail addresses. Free mailboxes prove nothing. */
export function ownDomainsOf(c: { emails?: ReadonlyArray<unknown> | null }): ReadonlySet<string> {
  const out = new Set<string>();
  for (const e of c.emails ?? []) {
    const s = String(e ?? "");
    if (!s.includes("@")) continue;
    const d = s.slice(s.lastIndexOf("@") + 1).trim().toLowerCase();
    if (!d || FREE_MAIL.has(d)) continue;
    const core = coreDomain(d);
    if (core) out.add(core);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * R0b — OUR OWN NUMBER / OUR OWN ADDRESS IS NEVER A COUNTERPARTY'S.
 *
 * Owner finding 2026-12-17: (956) 725-5557 is TIO Perfumes' own line. It is on file as the main
 * phone of AB Diversified (contact_code 30024) AND of DJR Trading (30395), both imported from the
 * Master Database. A counterparty record can never legitimately carry our own switchboard, our
 * own e-mail or our own domain — it means the field was filled from our side of the correspondence
 * (a signature block, a letterhead, a reply-to) instead of theirs.
 *
 * This is a refusal, not a question: the value is wrong on that profile by definition.
 * ------------------------------------------------------------------ */

/** Our own identifiers, supplied by the caller from tenant configuration — never hardcoded here. */
export type OurIdentity = {
  phones?: ReadonlyArray<unknown> | null;
  emails?: ReadonlyArray<unknown> | null;
  domains?: ReadonlyArray<unknown> | null;
};

const last10 = (v: unknown): string => {
  const d = String(v ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
};

/**
 * True when a found value is one of OUR identifiers. Phones compare on the last ten digits so the
 * country code and the formatting do not matter; e-mails compare whole; domains compare on the
 * registrable part, so `mail.ours.com` is ours.
 */
export function isOurOwnValue(kind: string, value: unknown, ours: OurIdentity): boolean {
  if (kind === "phone") {
    const k = last10(value);
    return k !== "" && (ours.phones ?? []).some((p) => last10(p) === k);
  }
  if (kind === "email") {
    const v = String(value ?? "").trim().toLowerCase();
    if (!v) return false;
    if ((ours.emails ?? []).some((e) => String(e ?? "").trim().toLowerCase() === v)) return true;
    const core = coreDomain(v);
    return core !== "" && (ours.domains ?? []).some((d) => coreDomain(d) === core);
  }
  if (kind === "website" || kind === "domain") {
    const core = coreDomain(value);
    return core !== "" && (ours.domains ?? []).some((d) => coreDomain(d) === core);
  }
  return false;
}

/**
 * Gate every found value against our own identity. Our own number on somebody else's profile is
 * refused outright — it is not a question for the owner, it is a known-wrong value.
 */
export function gateOurOwnValue(kind: string, value: unknown, ours: OurIdentity, inner: QueueVerdict): QueueVerdict {
  if (!isOurOwnValue(kind, value, ours)) return inner;
  return {
    decision: "rejected",
    reason: `this is our own ${kind}, not the company's — it came from our side of the correspondence`.slice(0, 1500),
    rule: "ours:not-theirs",
  };
}

export type OwnershipProof = "email-domain" | "name-on-page" | null;

/**
 * R0 — the page must belong to THIS company before anything on it is own-site evidence.
 * Returns the proof that was found, or null with the reason it is not proven.
 */
export function siteBelongsToCompany(
  c: { name?: unknown; legalName?: unknown; emails?: ReadonlyArray<unknown> | null },
  page: { url?: unknown; text?: unknown },
): { belongs: boolean; by: OwnershipProof; reason: string } {
  const host = coreDomain(page.url);
  const own = ownDomainsOf(c);
  if (host && own.has(host)) return { belongs: true, by: "email-domain", reason: `the page is on ${host}, a domain the company already uses` };

  const text = String(page.text ?? "");
  if (text) {
    const hay = nameTokens(noPlace(text));
    for (const n of [c.name, c.legalName]) {
      const needle = nameTokens(noPlace(String(n ?? "")));
      if (needle.length && hay.length && containsRun(hay, needle)) {
        return { belongs: true, by: "name-on-page", reason: `the company's own name is printed on the page` };
      }
    }
  }

  const expected = own.size ? [...own].join(", ") : "none on file";
  return {
    belongs: false,
    by: null,
    reason: `the page ${host || "(unreadable address)"} is not proven to be this company: its name is not printed on it and its own domains are ${expected}`,
  };
}

/**
 * Gate every own_site / own_social verdict through R0. A value from a page that is not proven to
 * belong to the company is a question for the owner, never an applied fact — whatever the inner
 * rule decided.
 */
export function gateOwnPageVerdict(
  sourceType: unknown,
  c: { name?: unknown; legalName?: unknown; emails?: ReadonlyArray<unknown> | null },
  page: { url?: unknown; text?: unknown },
  inner: QueueVerdict,
): QueueVerdict {
  const src = String(sourceType ?? "");
  if (src !== "own_site" && src !== "own_social") return inner;
  if (inner.decision === "rejected") return inner;
  const owned = siteBelongsToCompany(c, page);
  if (owned.belongs) return inner;
  return { decision: "queued", reason: `not this company's page: ${owned.reason}`.slice(0, 1500), rule: "site:not-own" };
}

/** A "name" that is a mailbox word (Info, Sales Department, Customer Service) is not a person. */
export function isMailboxName(name: unknown): boolean {
  const t = strip(name).replace(/[^a-z ]+/g, " ").split(" ").filter(Boolean);
  const dept = new Set(["department", "dept", "team", "desk", "service", "services", "customer", "office", "support", "care", "enquiries", "inquiries", "reception"]);
  return t.length > 0 && t.every((w) => w in MAILBOX || dept.has(w));
}

/**
 * R3 — a person who is not on file. It is a question ("add this person?") only when the name is printed with a role on the company's
 * own site, own social page or a registry. A mailbox word, a name with no role, and a profile that is not one of those pages are not.
 */
export function personQuestion(p: { name: unknown; role?: unknown; sourceType: unknown }): QueueVerdict {
  const name = String(p.name ?? "").trim(), role = String(p.role ?? "").trim(), src = String(p.sourceType ?? "");
  if (isMailboxName(name)) return { decision: "rejected", reason: "mailbox word, not a person", rule: "person:mailbox" };
  if (src === "linkedin") return { decision: "rejected", reason: "LinkedIn profile only: the person is not printed on the company's own site, social page or registry", rule: "person:linkedin" };
  if (!OWN_PAGE_SOURCES.has(src)) return { decision: "queued", reason: role ? `add this person? ${name} — ${role}`.slice(0, 1500) : "person not on file: never applied", rule: "person:other-source" };
  if (!role) return { decision: "rejected", reason: "name printed with no role", rule: "person:no-role" };
  return { decision: "queued", reason: `add this person? ${name} — ${role}`.slice(0, 1500), rule: "person:with-role" };
}

/**
 * R4 — a title found for a person. On file with a blank title -> the question "title for <name>"; on file with another title -> the
 * question with both; on file with the same title -> a confirmation; not on file -> the person rule (R3).
 */
export function titleQuestion(t: { name: unknown; title: unknown; onFile: boolean; titleOnFile?: unknown; sourceType: unknown }): QueueVerdict {
  const name = String(t.name ?? "").trim(), title = String(t.title ?? "").trim(), cur = String(t.titleOnFile ?? "").trim();
  if (!t.onFile) return personQuestion({ name, role: title, sourceType: t.sourceType });
  if (!cur) return { decision: "queued", reason: `title for ${name}: ${title}`.slice(0, 1500), rule: "title:blank" };
  if (sameFieldValue("company_name", cur, title)) return { decision: "applied", reason: "confirms the title on file", rule: "title:same" };
  return { decision: "queued", reason: `found title ${title} for ${name}; on file ${cur}`.slice(0, 1500), rule: "title:different" };
}

/** A value is stored only if it is literally in the saved page text (the check_evidence.py rule, inside the engine). */
export function valueInEvidence(kind: Candidate["kind"], value: string, pageText: string): boolean {
  if (kind === "phone") { const k = phone10(value); return k !== null && digits(pageText).includes(k); }
  const v = strip(value).replace(/\s+/g, " ");
  return v.length > 0 && strip(pageText).replace(/\s+/g, " ").includes(v);
}

/** Phone normalised to international format; the country is checked against the address written in the same step. */
export function normalizePhone(phone: string, address?: Location | null): { e164: string | null; country: string | null; agreesWithAddress: Agreement } {
  const d = digits(phone), raw = phone.trim();
  if (d.length < 10) return { e164: null, country: null, agreesWithAddress: "unknown" };
  const intl = raw.startsWith("+") || raw.startsWith("00");
  const body = raw.startsWith("00") ? d.slice(2) : d;
  const e164 = intl ? `+${body}` : body.length === 10 && NANP_AREA[body.slice(0, 3)] ? `+1${body}` : body.length === 11 && body.startsWith("1") ? `+${body}` : null;
  const pl = placeOfPhone(e164 ?? phone);
  return { e164, country: pl.country, agreesWithAddress: address ? placesAgree(pl, placeOfLocation(address)) : "unknown" };
}
/** Contact and legal page names per language (reader's list). */
export const CONTACT_PAGE_WORDS: ReadonlyArray<string> = ["contact", "contact us", "about", "about us", "legal", "contacto", "contactanos", "aviso legal", "quienes somos",
  "impressum", "kontakt", "contatti", "chi siamo", "note legali", "mentions legales", "nous contacter", "контакты", "о компании"];

export type PageState = "ok" | "stale" | "closed";
/** A page older than 24 months, or one saying "closed", sets closed/unknown instead of filling a phone. */
export function pageState(page: { text: string; date?: string | null }, now: Date): PageState {
  if (/\b(permanently closed|has ceased operations|ceased operations|out of business|store closed|closed down|cerrado permanentemente|cierre definitivo)\b/i.test(page.text)) return "closed";
  if (page.date) { const t = Date.parse(page.date); if (Number.isFinite(t) && now.getTime() - t > 24 * 30.44 * 86_400_000) return "stale"; }
  return "ok";
}

const PERFUME_WORDS = /\b(perfum\w*|fragranc\w*|parfum\w*|cologne|colonia|eau de|cosmetic\w*|beauty|belleza|duty free)\b/i;
const OTHER_TRADE: ReadonlyArray<[RegExp, string]> = [[/\b(trucking|freight|carrier|logistics|transporte|servicio de carga|customs broker|agencia aduanal)\b/i, "trucking / freight"],
  [/\b(pharmacy|farmacia|drugstore)\b/i, "pharmacy"], [/\b(jewel\w*|joyeria)\b/i, "jeweler"], [/\b(real estate|realtor|bienes raices|inmobiliaria)\b/i, "real estate"]];
/** Not a perfume business -> tagged with the trade found; kept as a contact, excluded from perfume research. */
export function classifyBusiness(pageText: string): { notPerfume: boolean; trade: string | null } {
  if (PERFUME_WORDS.test(pageText)) return { notPerfume: false, trade: null };
  const hit = OTHER_TRADE.find(([re]) => re.test(pageText));
  return hit ? { notPerfume: true, trade: hit[1] } : { notPerfume: false, trade: null };
}

// ---------------------------------------------------------------------------------------------------- operations
export const METHODS = ["owner_data", "own_site", "exact_email_search", "name_place_search", "tenant_pages", "registry", "linkedin"] as const;
export type Method = (typeof METHODS)[number];
export type Attempt = { method: Method; outcome: "done" | "blocked" | "error"; resultCount?: number };
export type ResearchStatus = { status: "found" | "not_public" | "not_finished"; missing: Method[]; nextAction: string | null };

/** Methods still owed. A blocked or failed attempt is still owed, so an interrupted run resumes from the ledger. */
export const pendingMethods = (attempts: ReadonlyArray<Attempt>): Method[] => METHODS.filter((m) => !attempts.some((a) => a.method === m && a.outcome === "done"));
/** "None" exists only when every method has a finished attempt; a blocked attempt is "not finished", never "none". */
export function researchStatus(attempts: ReadonlyArray<Attempt>, appliedCount: number): ResearchStatus {
  if (appliedCount > 0) return { status: "found", missing: pendingMethods(attempts), nextAction: null };
  const missing = pendingMethods(attempts);
  if (missing.length) return { status: "not_finished", missing, nextAction: `run ${missing[0]}` };
  return { status: "not_public", missing: [], nextAction: "ask by email: please confirm your company, phone and address" };
}
/** Dead-site companies go to the registry and social sources automatically; the saved page stays the evidence. */
export const nextSourcesAfter = (event: "site_dead" | "search_blocked"): Method[] => (event === "site_dead" ? ["registry", "tenant_pages", "linkedin"] : ["own_site", "registry"]);
/** Runs are keyed by company and method: safe to repeat, never duplicated. */
export const jobKey = (companyId: string, method: Method): string => `${companyId}:${method}`;
/** The spend meter stops before the credit ends and reports it. */
export function spendGuard(spent: number, limit: number, nextCost: number): { allowed: boolean; reason: string } {
  const allowed = spent + nextCost <= limit;
  return { allowed, reason: allowed ? "within credit" : `stopped before the credit ends: ${spent.toFixed(2)} of ${limit.toFixed(2)} spent` };
}

// ---------------------------------------------------------------------------------------------------- Google business listing
/**
 * ROUND 162.3 (owner 12-14-2026 16:15 CT "use other search engines, tools, linkedin, google… find a solution"): one Google
 * business listing for one company. The listing IS the company only when
 *   (a) site:      its website is on the company's own website or own mail domain, OR
 *   (b) phone:     its phone equals a phone on file (last 8 digits), OR
 *   (c) name_city: its name equals the company's (normalised, not a trade-words-only name) AND it is in the same city
 *                  (same state, then same country, when no city is on file) AND its type is not plainly another trade
 *                  AND its website does not contradict the company's own domain.
 * Everything else goes to the owner's queue with the listing shown. A listing with a different site and no phone match is
 * never accepted (scripts/verify-google-place-accept-rule.mjs). A permanently closed listing is a note, never contact data.
 */
export type PlaceListing = { name: string; website?: string | null; phone?: string | null; phone_intl?: string | null; city?: string | null;
  state?: string | null; country?: string | null; primary_type?: string | null; business_status?: string | null };
export type PlaceCompany = { name: string; website?: string | null; domain?: string | null; emails?: ReadonlyArray<string | null>;
  phones?: ReadonlyArray<string | null>; city?: string | null; state?: string | null; country?: string | null };
export type PlaceVerdict = { accept: boolean; by: "site" | "phone" | "name_city" | null; closed: boolean; reason: string };

/** Hosts that are a page on someone else's platform, never a business's own site. */
const PLATFORM_HOST = /(^|\.)(facebook\.com|fb\.com|instagram\.com|linktr\.ee|wa\.me|whatsapp\.com|google\.com|business\.site|goo\.gl|g\.page|mercadolibre\.com(\.mx)?|amazon\.com|ebay\.com|etsy\.com|tiktok\.com|twitter\.com|x\.com|youtube\.com|linkedin\.com|yelp\.com|wixsite\.com|square\.site|shopify\.com|blogspot\.com)$/;
/** primaryType values that are plainly not a perfume / cosmetics / trading business. */
export const PLACE_OTHER_TRADE = new Set(["restaurant", "cafe", "bar", "fast_food_restaurant", "bakery", "lodging", "hotel", "motel", "hospital", "doctor",
  "dentist", "school", "primary_school", "secondary_school", "university", "church", "place_of_worship", "bank", "atm",
  "gas_station", "car_dealer", "car_repair", "car_wash", "real_estate_agency", "lawyer", "insurance_agency", "gym", "veterinary_care",
  "government_office", "city_hall", "local_government_office", "police", "post_office", "parking", "storage", "moving_company", "plumber",
  "electrician", "roofing_contractor", "general_contractor", "funeral_home", "cemetery", "tourist_attraction", "park", "apartment_building"]);
const COUNTRY_ALIAS: Readonly<Record<string, string>> = { us: "us", usa: "us", "united states": "us", "united states of america": "us", "estados unidos": "us",
  mx: "mx", mexico: "mx", mex: "mx", "mexico df": "mx" };
const countryKey = (c: unknown): string => { const k = strip(c).replace(/\./g, ""); return COUNTRY_ALIAS[k] ?? k; };
const last8 = (s: unknown): string | null => { const d = digits(s); return d.length >= 8 ? d.slice(-8) : null; };
const ownHost = (h: string | null): string | null => (h && !isProviderDomain(h) && !PLATFORM_HOST.test(h) ? h : null);
const sameHost = (a: string, b: string): boolean => a === b || a.endsWith("." + b) || b.endsWith("." + a);
const blank = (v: unknown): boolean => { const t = strip(v); return !t || t === "not verified"; };

export function googlePlaceVerdict(company: PlaceCompany, listing: PlaceListing): PlaceVerdict {
  const closed = String(listing.business_status ?? "").toUpperCase() === "CLOSED_PERMANENTLY";
  const ours = [...new Set([hostOf(company.website), hostOf(company.domain), ...(company.emails ?? []).map(domainOfEmail)]
    .map((h) => ownHost(h)).filter((h): h is string => !!h))];
  const theirs = ownHost(hostOf(listing.website));
  const onFile = new Set((company.phones ?? []).map(last8).filter((p): p is string => !!p));
  const phoneHit = [listing.phone, listing.phone_intl].map(last8).find((p) => p && onFile.has(p)) ?? null;
  const out = (accept: boolean, by: PlaceVerdict["by"], reason: string): PlaceVerdict =>
    ({ accept: accept && !closed, by: accept ? by : null, closed, reason: closed && accept ? `${reason}; the listing is permanently closed: a note, not contact data` : reason });
  if (theirs && ours.some((h) => sameHost(h, theirs))) return out(true, "site", `the listing's website ${theirs} is the company's own domain`);
  if (phoneHit) return out(true, "phone", `the listing's phone ends ${phoneHit}, a phone on file`);
  if (theirs && ours.length) return out(false, null, `the listing's website ${theirs} is not the company's domain (${ours.join(", ")}) and no phone matches`);
  if (!nameKey(listing.name) || nameKey(listing.name) !== nameKey(company.name)) return out(false, null, "the listing's name is not the company's name");
  if (isCommonWordName(company.name)) return out(false, null, "the name is trade words only: it cannot match on the name alone");
  if (listing.primary_type && PLACE_OTHER_TRADE.has(listing.primary_type)) return out(false, null, `the listing is a ${listing.primary_type.replace(/_/g, " ")}, another trade`);
  if (!blank(company.city)) {
    return strip(listing.city) && strip(listing.city) === strip(company.city)
      ? out(true, "name_city", `same name and the same city (${listing.city})`)
      : out(false, null, `same name, but the listing is in ${listing.city ?? "an unknown city"}, not ${company.city}`);
  }
  if (!blank(company.state)) {
    return strip(listing.state) && strip(listing.state).replace(/\./g, "") === strip(company.state).replace(/\./g, "")
      ? out(true, "name_city", `same name and the same state (${listing.state}); no city on file`)
      : out(false, null, `same name, but the listing is in ${listing.state ?? "an unknown state"}, not ${company.state}`);
  }
  if (!blank(company.country)) {
    return listing.country && countryKey(listing.country) === countryKey(company.country)
      ? out(true, "name_city", `same name and the same country (${listing.country}); no city or state on file`)
      : out(false, null, `same name, but the listing is in ${listing.country ?? "an unknown country"}, not ${company.country}`);
  }
  return out(false, null, "same name, but no city, state or country on file to compare");
}

// ------------------------------------------------------------------ own domain = certain (ROUND 172.1a)
/**
 * Owner law (12-14 16:45 CT, ROUND 172.1a): an email whose host is the company's OWN domain belongs to that company — it is written,
 * never queued (11 @acme-lux.com addresses sat as suggestions). A company's own hosts: its domain, its website host, and the host of
 * every email already on it. Free-mail / provider hosts never count. A host carried by two or more companies is NOT certain (sister
 * companies, shared group mail): it returns null and stays for the owner.
 */
export type HostCompany = { id: string; domain?: string | null; website?: string | null; emails?: ReadonlyArray<string | null | undefined> };
const companyOwnHost = (v: unknown): string | null => {
  const h = String(v ?? "").includes("@") ? domainOfEmail(v) : hostOf(v) ?? (strip(v) || null);
  const x = h ? h.replace(/^www\./, "").replace(/\.$/, "") : null;
  return x && x.includes(".") && !isProviderDomain(x) && !PLATFORM_HOST.test(x) ? x : null;
};
/** host -> the ids of the companies that own it. */
export function ownHostIndex(companies: ReadonlyArray<HostCompany>): Map<string, string[]> {
  const ix = new Map<string, string[]>();
  for (const co of companies) {
    const hosts = new Set([companyOwnHost(co.domain), companyOwnHost(co.website), ...(co.emails ?? []).map((e) => companyOwnHost(e))].filter((h): h is string => !!h));
    for (const h of hosts) { const ids = ix.get(h) ?? []; if (!ids.includes(co.id)) ids.push(co.id); ix.set(h, ids); }
  }
  return ix;
}
/** The one company whose own domain this email is on, or null (free mail, no company, or two companies share the host). */
export function ownDomainCompany(email: unknown, ix: ReadonlyMap<string, ReadonlyArray<string>>): string | null {
  const h = String(email ?? "").includes("@") ? companyOwnHost(email) : null;
  const ids = h ? ix.get(h) : undefined;
  return ids && ids.length === 1 ? ids[0]! : null;
}
