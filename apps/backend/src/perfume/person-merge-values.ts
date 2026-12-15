/**
 * L6 — A MERGE CARRIES EVERYTHING (ROUND 174.1, owner 12-14 verbatim: "the same person cannot have 2 different contacts, they must be
 * merged, all the data must be merged for the person if appear multiple times, that means emails telepohnnes, cel phones etc.").
 *
 * The values the kept person holds after a merge are the UNION of both people: every email and other email, every phone (one per
 * number, last 10 digits), every phone label (the kept person's label wins when both labelled one number), and every distinct title.
 * Pure. The one write path is mergePeoplePair() (person-duplicates.service.ts); guard scripts/verify-merge-preserves-all-values.mjs.
 */
export type PersonValues = {
  email: string | null;
  other_emails?: ReadonlyArray<string | null | undefined> | null;
  phones?: ReadonlyArray<string | null | undefined> | null;
  phone_labels?: Readonly<Record<string, unknown>> | null;
  title?: string | null;
};
export type MergedValues = { email: string | null; other_emails: string[]; phones: string[]; phone_labels: Record<string, unknown> | null; title: string | null };

const words = (s: string | null | undefined): string[] =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9@.]+/g, " ").split(" ").filter(Boolean);
const key10 = (p: string): string => p.replace(/\D/g, "").slice(-10);
/** A formatted number ("+1 (917) 361-7220") is the better spelling of the same number ("+19173617220"). */
const formatted = (p: string): boolean => /^\+\d/.test(p) && /\(/.test(p);

/** Every distinct title, in order, joined " / " (accent / case / punctuation blind). */
export function allTitles(titles: ReadonlyArray<string | null | undefined>): string | null {
  const out: string[] = [];
  for (const t of titles) {
    const v = (t ?? "").trim();
    if (v && !out.some((x) => words(x).join(" ") === words(v).join(" "))) out.push(v);
  }
  return out.length ? out.join(" / ").slice(0, 300) : null;
}

/** Every phone of both, one per number; a number of under 10 digits is compared whole. The formatted spelling is kept. */
export function unionPhones(...lists: ReadonlyArray<ReadonlyArray<string | null | undefined> | null | undefined>): string[] {
  const out: string[] = [];
  for (const list of lists) for (const raw of list ?? []) {
    const p = String(raw ?? "").trim(); if (!p) continue;
    const k = key10(p) || p;
    const i = out.findIndex((q) => (key10(q) || q) === k);
    if (i < 0) out.push(p); else if (formatted(p) && !formatted(out[i]!)) out[i] = p;
  }
  return out;
}

/** The kept person's values after `gone` is merged into `keep`. mainEmail (optional) picks the main address among the union. */
export function unionPersonValues(keep: PersonValues, gone: PersonValues, mainEmail?: string | null): MergedValues {
  const all = [keep.email, ...(keep.other_emails ?? []), gone.email, ...(gone.other_emails ?? [])]
    .map((e) => String(e ?? "").trim()).filter(Boolean);
  const lower = [...new Set(all.map((e) => e.toLowerCase()))];
  const pick = (mainEmail ?? "").trim().toLowerCase();
  const email = pick && lower.includes(pick) ? pick : (keep.email ?? gone.email ?? null)?.trim().toLowerCase() || null;
  const other_emails = lower.filter((e) => e !== email);
  const phones = unionPhones(keep.phones, gone.phones);
  const labels = { ...(gone.phone_labels ?? {}), ...(keep.phone_labels ?? {}) };
  return { email: email ? all.find((e) => e.toLowerCase() === email) ?? email : null, other_emails, phones,
    phone_labels: Object.keys(labels).length ? labels : null, title: allTitles([keep.title, gone.title]) };
}
