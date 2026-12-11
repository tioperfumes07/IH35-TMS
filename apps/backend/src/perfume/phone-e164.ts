/**
 * PERFUME — phone number E.164 normalizer.
 *
 * L.95.2 (2026-12-10): contacts imported before this module existed have phones stored as raw
 * strings ("(888) 748-6389", "( 664) 104 1751"). The import path and the repair tool both use
 * this module to normalize before storing.
 *
 * Rules:
 *  - Strip all non-digits.
 *  - 11 digits, first = 1 → US landline/mobile: +1XXXXXXXXXX
 *  - 12 digits, first two = 52 → MX: +52XXXXXXXXXX
 *  - 13 digits, first three = 521 → MX mobile (pre-2019 format): +52XXXXXXXXXX (drop the extra 1)
 *  - 10 digits, starts with known MX area code AND countryHint="MX" → +52XXXXXXXXXX
 *  - 10 digits, all others → US: +1XXXXXXXXXX
 *  - 7 digits (local US) with areaCode hint → +1{areaCode}XXXXXXX (rare; skip unless code given)
 *  - Anything else → null (unparseable; kept as-is in the DB for the owner to review)
 *
 * Pure functions only — no DB, no I/O.
 */

export type PhoneCountry = "US" | "MX";

/**
 * Mexican area codes (NXX, 3 digits) that may appear in a 10-digit number and are unambiguously MX.
 * Border area codes (956=Laredo TX, 210=San Antonio TX, 915=El Paso TX) are US despite being adjacent.
 * Owner's mention of "867" = Nuevo Laredo MX; "664" = Tijuana MX; "686" = Mexicali MX.
 */
const MX_AREA_CODES = new Set([
  // Baja California
  "664", // Tijuana
  "686", // Mexicali
  "646", // Ensenada
  "665", // Tecate
  "663", // Rosarito
  // Sonora
  "631", // Nogales
  "638", // Caborca
  "662", // Hermosillo
  "644", // Obregon
  "642", // Navojoa
  // Chihuahua
  "614", // Chihuahua city
  "626", // Parral
  "636", // Delicias
  // Tamaulipas / Nuevo León border
  "867", // Nuevo Laredo
  "868", // Matamoros
  "899", // Reynosa
  "834", // Ciudad Victoria
  "836", // Nuevo Laredo area
  // Coahuila
  "844", // Saltillo
  "862", // Monclova
  "861", // Piedras Negras
  // Mexico City & large centers
  "55",  // Mexico City (2-digit; handled by startsWith check)
  "81",  // Monterrey (2-digit)
  "33",  // Guadalajara (2-digit)
  "222",  // Puebla
  "449", // Aguascalientes
]);

/**
 * Normalize a raw phone string to E.164 format.
 * @param raw   The raw phone string as stored (e.g. "(888) 748-6389" or "( 664) 104 1751").
 * @param hint  Country hint from the person's company.country. Used to disambiguate 10-digit numbers.
 * @returns     E.164 string ("+1..." or "+52...") or null if unparseable.
 */
export function normalizePhoneE164(raw: string, hint?: PhoneCountry | null): string | null {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return null;

  // International numbers with spaces or +0 dialing prefix: "+971 4 226 2022" → "+97142262022",
  // "+0033681238928" → "+33681238928", "+0097142262022" → "+97142262022".
  // Skip if any letter present (extensions like "ext 123" must not be absorbed).
  if (raw.trimStart().startsWith("+") && !/[a-zA-Z]/.test(raw)) {
    const stripped = `+${digits}`;
    if (isE164(stripped)) return stripped;
    // Strip leading zeros (old international dialing prefix, e.g. +00971... or +0033...)
    const noLeadingZeros = `+${digits.replace(/^0+/, "")}`;
    if (noLeadingZeros !== stripped && isE164(noLeadingZeros)) return noLeadingZeros;
  }

  // 12-digit with leading 0 (old domestic long-distance format: "01 812 150 3565"):
  // strip the leading 0 and apply existing country-code rules.
  if (digits.length === 12 && digits[0] === "0") {
    const stripped12 = digits.slice(1); // → 11 digits
    if (stripped12[0] === "1") return `+1${stripped12.slice(1)}`; // US
    if (stripped12.slice(0, 2) === "52") return `+52${stripped12.slice(2)}`; // MX
  }

  // Already-long numbers with explicit country code
  if (digits.length === 11 && digits[0] === "1") return `+1${digits.slice(1)}`;
  if (digits.length === 12 && digits.slice(0, 2) === "52") return `+52${digits.slice(2)}`;
  // Pre-2019 MX mobile: +521NNNXXXXXXX → normalize to +52NNNXXXXXXX (drop the mobile prefix 1)
  if (digits.length === 13 && digits.slice(0, 3) === "521") return `+52${digits.slice(3)}`;

  if (digits.length === 10) {
    // Check known MX 3-digit area codes first
    const area3 = digits.slice(0, 3);
    const area2 = digits.slice(0, 2);
    const isMxArea = MX_AREA_CODES.has(area3) || MX_AREA_CODES.has(area2);
    if (isMxArea && hint === "MX") return `+52${digits}`;
    // US toll-free and standard area codes that look numeric but are definitely US
    return `+1${digits}`;
  }

  // 7-digit local (no area code) — unparseable without more context
  return null;
}

/**
 * Returns true if `phone` is already valid E.164 (starts with +, 8–15 digits).
 * This is the P1 check: a phone that fails this needs normalization.
 */
export function isE164(phone: string): boolean {
  return /^\+[1-9]\d{7,14}$/.test(phone);
}

/**
 * Normalize all phones in an array; keep entries that are already E.164 or that
 * normalizePhoneE164 produces a result for. Entries that cannot be normalized are kept
 * as-is so no data is silently dropped.
 */
export function normalizePhones(phones: string[], hint?: PhoneCountry | null): string[] {
  return phones.map((p) => {
    if (isE164(p)) return p;
    return normalizePhoneE164(p, hint) ?? p;
  });
}
