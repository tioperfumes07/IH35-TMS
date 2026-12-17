/**
 * ROUND 180.1: which country a stored phone number belongs to.
 *
 * A stored +52 or +1 is the default of the handset the contact was saved on, so those two codes are never evidence: the national digits are
 * tested against the MX, US and CA numbering plans (libphonenumber, max metadata), and only a number valid in more than one plan looks at
 * where the contact is. Every other stored code was typed on purpose and is trusted (180.1a): the number is that country's or it is
 * malformed, never re-read as MX or US. The national digits are never changed. Nothing here writes.
 */
import { PhoneNumber, parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/core";
import metadata from "libphonenumber-js/max/metadata";

export type PlaceHints = { country?: string | null; state?: string | null; city?: string | null; website?: string | null };
type HomeRegion = "MX" | "US" | "CA";
export type PhoneVerdict = {
  e164: string | null;
  /** MX, US or CA from the plans; any other country only when its own code was stored. */
  region: CountryCode | null;
  decision: "certain" | "ambiguous" | "malformed";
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

type National = { nsn: string } | { verdict: PhoneVerdict };

const malformed = (basis: string): National => ({ verdict: { e164: null, region: null, decision: "malformed", basis } });

/** Rule 1: the ten national digits, with a stored 52 or 1 (and the old Mexican 01 / 044 / 045 / 1 dialling prefix) taken off. */
function national(raw: string): National {
  const text = raw.trim().replace(/\s*(?:ext\.?|x|#)\s*\d{1,6}\s*$/i, "");
  let digits = text.replace(/\D/g, "");
  let coded = text.replace(/^[^+\d]+/, "").startsWith("+");
  if (digits.startsWith("00")) {
    digits = digits.slice(2);
    coded = true;
  }
  if (!coded && digits.length === 10) return { nsn: digits };

  const own = /^(?:52|1)(?:52|521|01|044|045|1)?(\d{10})$/.exec(digits) ?? (coded ? null : /^(?:01|044|045)(\d{10})$/.exec(digits));
  if (own) return { nsn: own[1]! };
  if (!coded || /^(?:52|1)/.test(digits)) return malformed("not ten national digits");

  // Any other stored code is trusted. A calling code shared by several countries can be valid with no single country to name.
  const stored = parsePhoneNumberFromString(`+${digits}`, metadata);
  if (!stored?.isValid()) return malformed("stored country code, number not valid there");
  return {
    verdict: {
      e164: stored.number,
      region: stored.country ?? null,
      decision: "certain",
      basis: "stored country code, not a handset default",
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
    ["mexico", "mx"].includes(country)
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

const certain = (nsn: string, region: HomeRegion, basis: string): PhoneVerdict => ({
  e164: `+${CALLING_CODE[region]}${nsn}`,
  region,
  decision: "certain",
  basis,
});

export function resolvePhoneRegion(raw: string, place: PlaceHints): PhoneVerdict {
  const read = national(raw);
  if ("verdict" in read) return read.verdict;
  const { nsn } = read;

  const valid = validRegions(nsn);
  if (valid.length === 0) return { e164: null, region: null, decision: "malformed", basis: "valid in no plan (MX, US, CA)" };
  if (valid.length === 1) return certain(nsn, valid[0]!, "numbering plan");

  const plans = valid.length === 2 ? "both plans" : "all three plans";
  const hit = fromPlace(nsn, valid, place);
  if (hit) return certain(nsn, hit.region, `${plans}; ${hit.rule}`);
  return { e164: null, region: null, decision: "ambiguous", basis: `${plans} (${valid.join(", ")}); no place hint decides` };
}
