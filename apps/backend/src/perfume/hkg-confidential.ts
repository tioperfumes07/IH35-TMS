/**
 * HKG confidentiality (HK Global Trading / HKG Duty Free — Ricardo Arbelaez, VP operations, email to the owner 2026-11-23,
 * forwarded 2026-11-28 22:15 CT): "Cualquier información que vayas a pasar a algún cliente, recuerda quitar nuestro número de Item.
 * Ese número no se le envía a nadie. No utilizar ninguna referencia a HKG ni correos de HKG."
 *
 * So nothing that leaves the desk for a customer may carry an HK item number, a reference to HKG, or an HKG email address:
 *   - the Send list has no "HK code" column (sendlist.service);
 *   - every outbound mail (lists and campaigns: mail/send.ts createSendBatch) is refused when its subject, body or an
 *     attachment name names HKG / HK Global / an HKG email domain;
 *   - campaign audiences never include an HKG person (campaigns.service audienceOf).
 * HK item numbers stay inside the app (item file, inventory home) for the owner's own use.
 */
export const HKG_EMAIL_DOMAINS = ["hkgdutyfree.com", "hkdutyfree.com", "hkglobaltrading.com"] as const;

const HKG_TEXT = /\bHKG\b|\bHK\s*G(?:lobal|LOBAL)\b|\bHK\s+Duty\s*Free\b|\bHKG\s*Duty\s*Free\b|hkg?dutyfree|hkglobaltrading|\bARWA\s+Group\b/i;

/** The first HKG reference in a text, or null. */
export function hkgReferenceIn(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = HKG_TEXT.exec(text);
  return m ? m[0] : null;
}

/** An address at an HKG domain (or a subdomain of one). */
export function isHkgEmail(email: string | null | undefined): boolean {
  const d = String(email ?? "").toLowerCase().split("@")[1]?.trim() ?? "";
  return HKG_EMAIL_DOMAINS.some((x) => d === x || d.endsWith(`.${x}`));
}

/** SQL predicate (on a lower-cased email expression) that is true for an HKG address. */
export const HKG_EMAIL_SQL = (expr: string) => `(${HKG_EMAIL_DOMAINS.map((d) => `${expr} LIKE '%@${d}' OR ${expr} LIKE '%.${d}'`).join(" OR ")})`;
