/**
 * Signature parser — extracts phones (E.164), title, website, LinkedIn from a plain-text email signature block.
 * Rules:
 *  - Phones: normalized to E.164 by the perfume phone module (libphonenumber); one it cannot decide is left out, never guessed.
 *  - Title: "VP of Sales", "Gerente de Ventas" etc. — first non-name, non-company, non-phone line in the sig block.
 *  - Website: starts with www. / http / https; not an email.
 *  - LinkedIn: linkedin.com/in/...
 */

import { normalizePhoneE164 } from "../../apps/backend/src/perfume/phone-e164.js";

export interface ParsedSig {
  phones: string[];
  title: string | null;
  website: string | null;
  linkedin: string | null;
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
 * @param countryHint  Known country of the sender; read only for a number with no code that is valid in more than one country.
 */
export function parseSig(sigBlock: string, countryHint: "US" | "MX" | "CA" | null = null): ParsedSig {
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
      const e164 = normalizePhoneE164(m[0], countryHint);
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
