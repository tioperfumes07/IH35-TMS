/**
 * ROUND 178.3 — a leaked person row with an email and no name: the name is read from the email's local part ONLY when every one of
 * these holds, else the person stays nameless. Never invented, never guessed from a message body ("Order Confirmation",
 * "Senior Vice President", "Middle East" came from that), never written to contact_companies.name.
 *   (a) the local part splits on . _ - into 2 or more tokens, every one purely alphabetic (a-z) and 2+ letters long;
 *   (b) no token is a department / role word (DEPARTMENT_STOPLIST: agroleo.dir -> "Agroleo Dir" is a department, not a person);
 *   (c) no token equals, or is contained in, the company name or a domain label (asgapharma.gerencia, allure.dorient.pro);
 *   (d) the result is not the company name.
 * SQL copy: perfume.person_name_from_email() (migration 202617910900). Guard: scripts/verify-person-name-not-department.mjs keeps the
 * two stoplists equal and runs this rule on the round's examples.
 */
export const DEPARTMENT_STOPLIST = ["dir", "direccion", "gerencia", "gerente", "contabilidad", "conta", "ventas", "sales", "compras", "purchasing",
  "admin", "administracion", "info", "contact", "contacto", "atencion", "office", "oficina", "finance", "facturacion", "billing", "hr", "rrhh",
  "export", "import", "logistics", "logistica", "ops", "operations", "marketing", "pro", "team", "store", "shop", "wholesale", "mayoreo",
  "service", "servicio", "support", "soporte", "orders", "pedidos"] as const;
const STOP = new Set<string>(DEPARTMENT_STOPLIST);

/** lower case, accents off, letters and digits only: "Perfumería Ñandú, S.A." -> "perfumerianandusa". */
export const squash = (s: unknown): string =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
/** The labels of a domain that say who it is: "mail.agroleo.com.mx" -> ["mail", "agroleo"] (the public suffix parts dropped). */
const SUFFIX_LABELS = new Set(["com", "net", "org", "co", "mx", "us", "uk", "es", "ca", "br", "ar", "biz", "info", "edu", "gob", "gov", "io"]);
export const domainLabels = (d: unknown): string[] =>
  String(d ?? "").toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#@]/)[0]!.split(".").filter((l) => l && !SUFFIX_LABELS.has(l));

export type NameFromEmail = { name: string } | { name: null; why: "shape" | "stoplist" | "company" };
export function personNameFromEmail(email: string, companyName: string | null, companyDomain: string | null = null): NameFromEmail {
  const at = email.indexOf("@");
  if (at <= 0) return { name: null, why: "shape" };
  const local = email.slice(0, at).toLowerCase(), domain = email.slice(at + 1);
  const tokens = local.split(/[._-]/).filter((t) => t !== "");
  if (tokens.length < 2 || tokens.some((t) => !/^[a-z]{2,}$/.test(t))) return { name: null, why: "shape" };
  if (tokens.some((t) => STOP.has(t))) return { name: null, why: "stoplist" };
  const co = squash(companyName), labels = [...domainLabels(domain), ...domainLabels(companyDomain)].map(squash).filter(Boolean);
  if (tokens.some((t) => (co && co.includes(t)) || labels.some((l) => l.includes(t)))) return { name: null, why: "company" };
  const name = tokens.map((t) => t[0]!.toUpperCase() + t.slice(1)).join(" ");
  if (co && squash(name) === co) return { name: null, why: "company" };
  return { name };
}
