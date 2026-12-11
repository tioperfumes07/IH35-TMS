/**
 * Signature parser — extracts phones (E.164), title, website, LinkedIn from a plain-text email signature block.
 * Rules:
 *  - Phones: normalize to E.164. Country inferred from the caller's hint (US/Canada=+1, MX=+52). Mexico area
 *    codes (55, 56, 33, 81, 664, 686, 656, 867, 899, 614, 618, 622, 631, 638, 644, 646, 648, 653, 662, 663,
 *    668, 674, 677, 712, 722, 731, 735, 744, 745, 747, 748, 753, 755, 756, 762, 771, 772, 773, 775, 777, 783,
 *    787, 833, 834, 844, 849, 862, 864, 868, 871, 872, 873, 878, 921, 924, 925, 932, 937, 938, 941, 951, 952,
 *    953, 954, 955, 958, 961, 962, 967, 968, 983, 984, 988, 993, 994, 996, 997, 998, 999) can appear as 10-digit
 *    local numbers that must become +52.
 *  - Title: "VP of Sales", "Gerente de Ventas" etc. — first non-name, non-company, non-phone line in the sig block.
 *  - Website: starts with www. / http / https; not an email.
 *  - LinkedIn: linkedin.com/in/...
 */

export interface ParsedSig {
  phones: string[];
  title: string | null;
  website: string | null;
  linkedin: string | null;
}

const MX_AREA_CODES = new Set([
  "55","56","33","81","664","686","656","867","899","614","618","622","631","638","644","646","648","653",
  "662","663","668","674","677","712","722","731","735","744","745","747","748","753","755","756","762","771",
  "772","773","775","777","783","787","833","834","844","849","862","864","868","871","872","873","878","921",
  "924","925","932","937","938","941","951","952","953","954","955","958","961","962","967","968","983","984",
  "988","993","994","996","997","998","999",
]);

/** True if `areaCode` (2–3 digits) is a known Mexico area code. */
function isMxArea(areaCode: string): boolean {
  return MX_AREA_CODES.has(areaCode);
}

/** Remove all non-digit characters. */
const digits = (s: string) => s.replace(/\D/g, "");

/**
 * Parse a raw phone token (may include spaces, dashes, parens, +) and return E.164, or null.
 * @param raw   The raw string from the signature.
 * @param countryHint  "US" | "MX" | "CA" — default assumption when the number has no country prefix.
 */
export function normalizePhone(raw: string, countryHint: "US" | "MX" | "CA"): string | null {
  const d = digits(raw);
  if (d.length < 7) return null;

  // Already has explicit + prefix: trust it
  if (raw.trimStart().startsWith("+")) {
    if (d.length >= 10 && d.length <= 15) return "+" + d;
    return null;
  }

  // 11-digit starting with 1: US/Canada
  if (d.length === 11 && d[0] === "1") return "+" + d;

  // 12-digit starting with 52: Mexico
  if (d.length === 12 && d.startsWith("52")) return "+" + d;

  // 10-digit: apply country hint or area-code heuristic
  if (d.length === 10) {
    const area2 = d.slice(0, 2);
    const area3 = d.slice(0, 3);
    if (countryHint === "MX" || isMxArea(area2) || isMxArea(area3)) return "+52" + d;
    return "+1" + d;
  }

  // 7-digit local (US): needs area code — cannot infer, skip
  if (d.length === 7) return null;

  return null;
}

/** Regexes that match phone-like tokens in a line. */
const PHONE_RE = /(?:\+?[\d][\d\s\-().]{6,18}[\d])/g;

/** Lines that look like a person's name (capitalized words, possibly with accents). */
const NAME_RE = /^[A-ZÁÉÍÓÚÜÑ][a-záéíóúüñ]+(?:\s+[A-ZÁÉÍÓÚÜÑ][a-záéíóúüñ]+){1,4}$/;

/** Lines that look like a company name (contains Inc, S.A., Corp, Ltd, etc.). */
const COMPANY_SUFFIX_RE = /\b(Inc\.?|Corp\.?|LLC\.?|Ltd\.?|S\.A\.|S\.A\. de C\.V\.|de C\.V\.|GmbH|BV|B\.V\.|Pte\.?)\b/i;

/** Lines that contain an email address. */
const EMAIL_RE = /[^\s]+@[^\s]+\.[^\s]+/;

/** Lines that look like a street address (number + street). */
const ADDRESS_RE = /^\d{1,6}\s+[A-Z]/i;

/** Lines that contain only separators / disclaimers. */
const SKIP_RE = /^[—\-_=*]{3,}$|confidential|disclaimer|legally\s+binding|privileged/i;

/** Extract the sig block: everything after the first "—" separator or after 5+ blank lines from the bottom. */
export function extractSigBlock(body: string): string {
  // Try standard sig delimiter
  const delimIdx = body.search(/^--\s*$/m);
  if (delimIdx >= 0) return body.slice(delimIdx + 3);
  // Fallback: last 20 lines
  const lines = body.split("\n");
  return lines.slice(Math.max(0, lines.length - 20)).join("\n");
}

/**
 * Parse a signature block (plain text) and return structured fields.
 * @param sigBlock   Text of the signature (after the "--" delimiter or last 20 lines).
 * @param countryHint  Used when normalizing 10-digit phone numbers.
 */
export function parseSig(sigBlock: string, countryHint: "US" | "MX" | "CA" = "US"): ParsedSig {
  const lines = sigBlock.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  const phones: string[] = [];
  let title: string | null = null;
  let website: string | null = null;
  let linkedin: string | null = null;

  for (const line of lines) {
    if (SKIP_RE.test(line)) continue;

    // LinkedIn
    const liMatch = line.match(/(?:linkedin\.com\/in\/|linkedin\.com\/pub\/)([^\s/?"]+)/i);
    if (liMatch) {
      linkedin ??= "https://www.linkedin.com/in/" + liMatch[1];
    }

    // Website (not email, not LinkedIn)
    if (!website && !EMAIL_RE.test(line) && !liMatch) {
      const urlMatch = line.match(/(?:https?:\/\/|www\.)[^\s,;]+/i);
      if (urlMatch && !urlMatch[0].toLowerCase().includes("linkedin")) {
        website = urlMatch[0].replace(/[.,;]+$/, "");
        if (!website.startsWith("http")) website = "https://" + website;
      }
    }

    // Phones: strip label prefix (Mobile:, Tel:, etc.) then scan for phone tokens
    const stripped = line.replace(/^(?:mobile|cell|cel|tel|phone|office|fax|direct|work|mob|ph|tél|teléfono|oficina|movil|móvil|whatsapp)[:\s]*/i, "");
    for (const m of stripped.matchAll(PHONE_RE)) {
      const e164 = normalizePhone(m[0], countryHint);
      if (e164 && !phones.includes(e164)) phones.push(e164);
    }

    // Title: first non-name, non-company, non-phone, non-email, non-url, non-address line of reasonable length
    if (!title && line.length >= 3 && line.length <= 120) {
      const hasPhone = stripped.matchAll(PHONE_RE) && [...stripped.matchAll(PHONE_RE)].length > 0;
      if (!hasPhone && !EMAIL_RE.test(line) && !ADDRESS_RE.test(line)
        && !COMPANY_SUFFIX_RE.test(line) && !NAME_RE.test(line)
        && !/^https?:|^www\./i.test(line) && !/^linkedin/i.test(line)
        && !SKIP_RE.test(line)) {
        title = line.replace(/^[|•·\-–—]\s*/, "").trim();
        if (title.length < 3 || title.length > 120) title = null;
      }
    }
  }

  return { phones, title, website, linkedin };
}
