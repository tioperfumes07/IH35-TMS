/**
 * PERFUME: the one phone module. Which country a number belongs to, and its E.164 form (ROUND 180.1, amendments a and b).
 *
 * The numbering plans come from libphonenumber (max metadata). There is no area-code table here: the one this file used to carry turned
 * New York 646 into Ensenada on any company marked Mexico, and stamped every number without a code +1.
 *
 * resolvePhoneRegion (ROUND 180.1e): a stored code the number is valid under wins. A stored +52 or +1 the number is NOT valid under is set
 * aside (a handset default), and the national digits are tested against MX, US and CA; only a number valid in more than one looks at where
 * the contact is. Every other stored code is trusted: the number is that country's or it is malformed, never re-read as MX or US.
 *
 * normalizePhoneE164: what a writer stores. It never changes a code that is valid as stored; undecided is null, never a guess.
 *
 * The national digits are never changed. Pure functions only: no DB, no I/O.
 */
import { PhoneNumber, parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/core";
import metadata from "libphonenumber-js/max/metadata";

export type PlaceHints = { country?: string | null; state?: string | null; city?: string | null; website?: string | null };
type HomeRegion = "MX" | "US" | "CA";
export type PhoneVerdict = {
  e164: string | null;
  /** MX, US or CA from the plans; any other country only when its own code was stored. */
  region: CountryCode | null;
  /** not_a_number: not a telephone number at all (a Nextel radio ID), as opposed to a phone number that is malformed. */
  decision: "certain" | "ambiguous" | "malformed" | "not_a_number";
  basis: string;
};

const REGIONS: readonly HomeRegion[] = ["MX", "US", "CA"];
const CALLING_CODE: Readonly<Record<HomeRegion, string>> = { MX: "52", US: "1", CA: "1" };

const US_POSTAL = new Set(
  ("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT " +
    "VT VA WA WV WI WY DC PR").split(" "),
);

/** The 32 states, with the short forms in common use. A short form that is also a US postal code (CO, MI...) is read as the US one. */
const MX_STATES = new Set([
  "aguascalientes", "ags", "baja california", "bc", "baja california sur", "bcs", "campeche", "camp", "chiapas", "chis", "chihuahua", "chih",
  "ciudad de mexico", "cdmx", "distrito federal", "df", "coahuila", "coahuila de zaragoza", "coah", "colima", "col", "durango", "dgo",
  "estado de mexico", "edomex", "edo mex", "mexico", "guanajuato", "gto", "guerrero", "gro", "hidalgo", "hgo", "jalisco", "jal",
  "michoacan", "michoacan de ocampo", "mich", "morelos", "mor", "nayarit", "nay", "nuevo leon", "nl", "oaxaca", "oax", "puebla", "pue",
  "queretaro", "qro", "quintana roo", "qroo", "q roo", "san luis potosi", "slp", "sinaloa", "sin", "sonora", "son", "tabasco", "tab",
  "tamaulipas", "tamps", "tlaxcala", "tlax", "veracruz", "veracruz de ignacio de la llave", "ver", "yucatan", "yuc", "zacatecas", "zac",
]);

/** Lower case, no accents; dots closed up ("N.L." is "nl"), every other mark a space. */
function plain(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

type National = { nsn: string; code: "52" | "1" | null; notes: string[] } | { verdict: PhoneVerdict };

const verdictOf = (decision: PhoneVerdict["decision"], basis: string, notes: ReadonlyArray<string>): National =>
  ({ verdict: { e164: null, region: null, decision, basis: [...notes, basis].join("; ") } });

/**
 * Rule 1, ROUND 180.1d: dialling forms come off BEFORE any plan is consulted, and every strip is named in the basis.
 * 011 (US / Canada) and 00 (most other countries) are how you dial out, never part of the number; a +1 typed in front of 011 is one too
 * many. 01 is the old Mexican long-distance prefix, 044 / 045 the old Mexican mobile ones, and the 1 after 52 the mobile digit retired
 * in the 2019 plan change. Then the stored 52 or 1 is set aside, and what is left must be the ten national digits.
 */
function national(raw: string): National {
  const notes: string[] = [];
  // A Nextel / iDEN radio ID ("72*627237*1") is not a telephone number at all.
  if (raw.includes("*")) return verdictOf("not_a_number", "Nextel radio ID, not a phone number", notes);
  const text = raw.trim().replace(/\s*(?:ext\.?|x|#)\s*\d{1,6}\s*$/i, "");
  let digits = text.replace(/\D/g, "");
  let coded = text.replace(/^[^+\d]+/, "").startsWith("+");
  const drop = (n: number, note: string): void => { digits = digits.slice(n); notes.push(note); };

  if (coded && digits.startsWith("1011") && digits.length > 13) drop(1, "dropped a +1 typed in front of 011");
  if (digits.startsWith("011") && digits.length > 11) { drop(3, "dropped the 011 international dialling prefix"); coded = true; }
  else if (digits.startsWith("00") && digits.length > 11) { drop(2, "dropped the 00 international dialling prefix"); coded = true; }
  else if (coded && digits.startsWith("0")) drop(digits.length - digits.replace(/^0+/, "").length, "dropped the 0 after the +");

  if (!coded) {
    if (digits.length === 10) return { nsn: digits, code: null, notes };
    if (digits.length === 7) return verdictOf("ambiguous", "7-digit local number with no area code", notes);
    if (digits.length === 12 && digits.startsWith("01")) return { nsn: digits.slice(2), code: null, notes: [...notes, "dropped the 01 Mexican long-distance prefix"] };
    if (digits.length === 13 && /^04[45]/.test(digits)) return { nsn: digits.slice(3), code: null, notes: [...notes, `dropped the old ${digits.slice(0, 3)} Mexican mobile prefix`] };
    if (!/^(?:1\d{10}|52\d{10,11})$/.test(digits)) return verdictOf("malformed", "not ten national digits", notes);
  }

  // A stored 52 or 1, with what may sit between it and the ten digits.
  const own = /^(52|1)(52|1|01|044|045)?(\d{10})$/.exec(digits);
  if (own) {
    const [, code, mid, nsn] = own as unknown as [string, "52" | "1", string | undefined, string];
    if (mid === "52") return { nsn, code: "52", notes: [...notes, `dropped a +${code} typed in front of +52`] };
    if (mid === "1" && code === "52") return { nsn, code, notes: [...notes, "dropped the legacy +52 1 mobile digit"] };
    if (mid === "1") return { nsn, code, notes: [...notes, "dropped a second 1"] };
    if (mid === "01") return { nsn, code, notes: [...notes, "dropped the 01 Mexican long-distance prefix"] };
    if (mid) return { nsn, code, notes: [...notes, `dropped the old ${mid} Mexican mobile prefix`] };
    return { nsn, code, notes };
  }
  if (/^(?:52|1)/.test(digits)) return verdictOf("malformed", "not ten national digits", notes);

  // Any other stored code is trusted. A calling code shared by several countries can be valid with no single country to name.
  const stored = parsePhoneNumberFromString(`+${digits}`, metadata);
  if (!stored?.isValid()) return verdictOf("malformed", "stored country code, number not valid there", notes);
  return {
    verdict: {
      e164: stored.number,
      region: stored.country ?? null,
      decision: "certain",
      basis: [...notes, "stored country code, not a handset default"].join("; "),
    },
  };
}

/** libphonenumber's isValidNumberForRegion. The max build does not export it, so the number is tested under each region's own metadata. */
function validRegions(nsn: string): HomeRegion[] {
  return REGIONS.filter((region) => {
    const number = new PhoneNumber(`+${CALLING_CODE[region]}${nsn}`, metadata);
    number.country = region;
    return number.isValid();
  });
}

function websiteHost(website: string | null | undefined): string {
  const text = (website ?? "").trim();
  if (!text) return "";
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return "";
  }
}

/**
 * Rule 4: country, state, .mx website; first hit wins. The city is not read (180.1a): the library has no Mexican city data.
 * A hint that points to a plan the number is not valid in does not fire.
 */
function fromPlace(nsn: string, valid: HomeRegion[], place: PlaceHints): { region: HomeRegion; rule: string } | null {
  const country = plain(place.country);
  const state = plain(place.state);
  const hits: Array<{ region: HomeRegion; rule: string } | null> = [
    ["mexico", "mx", "mex"].includes(country)
      ? { region: "MX", rule: `country ${place.country!.trim()}` }
      : ["usa", "us", "united states", "united states of america"].includes(country)
        ? { region: "US", rule: `country ${place.country!.trim()}` }
        : null,
    US_POSTAL.has(state.toUpperCase())
      ? { region: "US", rule: `state ${place.state!.trim()}` }
      : MX_STATES.has(state)
        ? { region: "MX", rule: `state ${place.state!.trim()}` }
        : null,
    websiteHost(place.website).endsWith(".mx") ? { region: "MX", rule: `website ${websiteHost(place.website)}` } : null,
  ];
  return hits.find((hit) => hit !== null && valid.includes(hit.region)) ?? null;
}

/**
 * ROUND 180.1c: +1 is the whole North American Numbering Plan, not only the US and Canada. Some area codes belong to its Caribbean
 * territories, and several are also Mexican LADAs (345 Cayman, 721 Sint Maarten, 868 Trinidad), so a territory number with no record to
 * decide it must never fall through to Mexico.
 * Owner ruling 2026-12-17 16:56 CT: only the territories his book actually holds (measured on his 3,603 companies) are kept. 664 is
 * Tijuana, always ("i dont know where montserrat is"), so it is a Mexican LADA and not listed.
 */
const NANP_TERRITORY: Readonly<Record<string, CountryCode>> = {
  "345": "KY", "658": "JM", "721": "SX", "787": "PR", "809": "DO", "829": "DO", "849": "DO", "868": "TT", "876": "JM", "939": "PR",
};
/** Territories of the United States: a record whose country says US is in them. */
const US_TERRITORY = new Set<CountryCode>(["PR", "VI", "GU", "MP", "AS"]);
const REGION_NAME = [new Intl.DisplayNames(["en"], { type: "region" }), new Intl.DisplayNames(["es"], { type: "region" })];
/** A country field compared as words: "St." is "saint", "&" and "and" / "y" drop out, "U.S." is "us". */
const countryWords = (value: string | null | undefined): string =>
  ` ${plain((value ?? "").replace(/&/g, " "))} `.replace(/ st /g, " saint ").replace(/ (and|y) /g, " ").replace(/\s+/g, " ").trim();
const US_NAMES = new Set(["us", "usa", "united states", "united states of america", "estados unidos"]);
function namesTerritory(country: string | null | undefined, territory: CountryCode): boolean {
  const c = countryWords(country);
  if (!c) return false;
  if (c === territory.toLowerCase()) return true;
  if (US_TERRITORY.has(territory) && US_NAMES.has(c)) return true;
  return REGION_NAME.some((names) => countryWords(names.of(territory)) === c);
}

/**
 * A number on a territory area code. Certain for the territory when the record's own country names it, or when the digits are not
 * also a valid Mexican number. A Mexican hint decides Mexico only when the digits are valid there. Anything else is ambiguous: queued.
 */
function territoryVerdict(nsn: string, territory: CountryCode, place: PlaceHints): PhoneVerdict {
  const inTerritory = (basis: string): PhoneVerdict => ({ e164: `+1${nsn}`, region: territory, decision: "certain", basis });
  if (namesTerritory(place.country, territory)) return inTerritory(`NANP territory ${territory}; country ${place.country!.trim()}`);
  if (place.state && plain(place.state).toUpperCase() === territory) return inTerritory(`NANP territory ${territory}; state ${place.state.trim()}`);
  if (!validRegions(nsn).includes("MX")) return inTerritory(`NANP territory ${territory}; not a Mexican number`);
  const mexico = fromPlace(nsn, ["MX"], place);
  if (mexico) return certain(nsn, "MX", `NANP territory ${territory} and a Mexican LADA; ${mexico.rule}`);
  return { e164: null, region: null, decision: "ambiguous", basis: `NANP territory ${territory} and a Mexican LADA; the record does not decide` };
}

const certain = (nsn: string, region: HomeRegion, basis: string): PhoneVerdict => ({
  e164: `+${CALLING_CODE[region]}${nsn}`,
  region,
  decision: "certain",
  basis,
});

/**
 * ROUND 180.1e, order of authority: (1) a stored +1 / +52 the number is valid under, on an area code that exists in that plan, WINS over
 * everything the record says; (2) the numbering plan when the digits are valid in only one; (3) the record's country or state only when the
 * digits are valid in several and no valid stored code exists; (4) otherwise queued. A company's country never overrides a stored code that
 * works (Puig Mexico's Miami +1 786 line stays +1; Coty's Mexico City +52 55 stays +52).
 * Under +1 the stored code names the region libphonenumber gives (US, CA, or a territory on the owner's book). A +1 on an area code of any
 * other territory is not taken: 664 is Tijuana, always (owner ruling 2026-12-17), so that number falls to the plan as before.
 */
function storedCodeWins(code: "52" | "1", nsn: string): PhoneVerdict | null {
  const n = parsePhoneNumberFromString(`+${code}${nsn}`, metadata);
  if (!n?.isValid() || !n.country) return null;
  const region = n.country;
  if (code === "52" && region !== "MX") return null;
  if (code === "1" && region !== "US" && region !== "CA" && !Object.values(NANP_TERRITORY).includes(region)) return null;
  const basis = `stored +${code}, valid in that plan (${region}); the record's country does not override it`;
  // A territory keeps its own label first, so the 180.2 sweep still queues it for the owner.
  const territory = code === "1" && region !== "US" && region !== "CA" ? `NANP territory ${region}; ` : "";
  return { e164: `+${code}${nsn}`, region, decision: "certain", basis: territory + basis };
}

export function resolvePhoneRegion(raw: string, place: PlaceHints): PhoneVerdict {
  const read = national(raw);
  if ("verdict" in read) return read.verdict;
  const v = (read.code && storedCodeWins(read.code, read.nsn)) || decide(read.nsn, place);
  return read.notes.length ? { ...v, basis: [...read.notes, v.basis].join("; ") } : v;
}

function decide(nsn: string, place: PlaceHints): PhoneVerdict {

  const territory = NANP_TERRITORY[nsn.slice(0, 3)];
  if (territory) return territoryVerdict(nsn, territory, place);

  const valid = validRegions(nsn);
  if (valid.length === 0) return { e164: null, region: null, decision: "malformed", basis: "valid in no plan (MX, US, CA)" };
  if (valid.length === 1) return certain(nsn, valid[0]!, "numbering plan");

  const plans = valid.length === 2 ? "both plans" : "all three plans";
  const hit = fromPlace(nsn, valid, place);
  if (hit) return certain(nsn, hit.region, `${plans}; ${hit.rule}`);
  return { e164: null, region: null, decision: "ambiguous", basis: `${plans} (${valid.join(", ")}); no place hint decides` };
}

/** Country hint for the normalizer: the company.country text ("Mexico", "MX", "US"...). */
export type PhoneCountry = string | null;

/**
 * Normalize a raw phone string to E.164, or null when it cannot be decided (the caller keeps what is stored).
 *
 * A stored code the number is valid under stays. A +1 or +52 the number is NOT valid under is corrected only when exactly one other plan
 * fits. The hint is the last resort: it is read only for a number with no code at all that is valid in more than one plan.
 */
export function normalizePhoneE164(raw: string, hint?: PhoneCountry): string | null {
  // An extension is part of what is stored, so a number carrying one is left alone.
  if (/(?:ext\.?|x|#)\s*\d+\s*$/i.test(raw) || (raw.trimStart().startsWith("+") && /[a-z]/i.test(raw))) return null;
  const read = national(raw);
  if ("verdict" in read) return read.verdict.e164;
  if (read.code) {
    const stored = `+${read.code}${read.nsn}`;
    if (parsePhoneNumberFromString(stored, metadata)?.isValid()) return stored;
    return resolvePhoneRegion(raw, {}).e164;
  }
  return resolvePhoneRegion(raw, { country: hint }).e164;
}

/**
 * Returns true if `phone` is already valid E.164 (starts with +, 8–15 digits).
 * This is the P1 check: a phone that fails this needs normalization.
 */
export function isE164(phone: string): boolean {
  return /^\+[1-9]\d{7,14}$/.test(phone);
}

/** Normalize all phones in an array. An entry that cannot be decided is kept as it is, so no data is dropped. */
export function normalizePhones(phones: string[], hint?: PhoneCountry): string[] {
  return phones.map((p) => normalizePhoneE164(p, hint) ?? p);
}
