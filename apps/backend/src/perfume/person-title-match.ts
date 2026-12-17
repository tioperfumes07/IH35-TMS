/**
 * ROUND 179.9 — which person on file a queued person_title was meant for. A found title is stored as "Name — Title" (splitTitle), often
 * on the company and not on a person (no person_id). It used to wait as "no person on file", even at a company with people, which told the
 * owner nothing. This names the person, or the ambiguity. It is a REPORT: it never applies, creates or moves anything.
 * Pure: no database.
 */
import { nameKey, sameFieldValue } from "./contact-match.rules.js";
import { splitTitle } from "./research-reconcile.service.js";

export type RosterPerson = { id: string; name: string | null; title: string | null };
export type TitleStatus = "title_blank" | "title_same" | "title_differs" | "several_same_name" | "close_name" | "name_not_on_file" | "names_no_person" | "company_no_people";
export type TitleMatch = { status: TitleStatus; names: string | null; title: string; person_id: string | null; people: string[]; reason: string };

/** The fixed words each status is counted under (no names in them, so the counts group). */
export const TITLE_BUCKET: Record<TitleStatus, string> = {
  title_blank: "person_title: meant for a person on file whose title is blank (owner decides)",
  title_same: "person_title: the person it names already has this title",
  title_differs: "person_title: the person it names has a different title (never overwritten)",
  several_same_name: "person_title: ambiguous — more than one person on file has that name",
  close_name: "person_title: ambiguous — names nobody on file exactly, but a close name is on file",
  name_not_on_file: "person_title: names a person who is not among the company's people",
  names_no_person: "person_title: ambiguous — the value is a bare title and names no person",
  company_no_people: "person_title: the company has no people on file",
};

const words = (s: unknown): string[] => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);
/** "Ana Ruiz" and "Ana Ruiz Lopez": every word (two or more) of the shorter name is in the longer one. A hint for the owner, never a match. */
export function closeName(a: unknown, b: unknown): boolean {
  const x = new Set(words(a)), y = new Set(words(b));
  const [s, l] = x.size <= y.size ? [x, y] : [y, x];
  return s.size >= 2 && [...s].every((w) => l.has(w));
}
const listed = (names: string[]): string => (names.length <= 5 ? names.join(", ") : `${names.slice(0, 5).join(", ")} and ${names.length - 5} more`);

export function matchTitle(value: string, roster: ReadonlyArray<RosterPerson>): TitleMatch {
  const cut = splitTitle(value);
  const bare = cut.title === "";
  const names = bare ? null : cut.name, title = bare ? cut.name : cut.title;
  const label = (p: RosterPerson): string => p.name?.trim() || "a person with no name";
  const out = (status: TitleStatus, reason: string, people: RosterPerson[] = []): TitleMatch =>
    ({ status, names, title, person_id: people.length === 1 && status.startsWith("title_") ? people[0]!.id : null, people: people.map(label), reason: reason.slice(0, 1500) });
  if (!roster.length) return out("company_no_people", `found title "${title}"${names ? ` for ${names}` : ""}; the company has no people on file`);
  if (!names) return out("names_no_person", `found title "${title}" but it names no person; on file: ${listed(roster.map(label))}`, [...roster]);
  const key = nameKey(names);
  const exact = key ? roster.filter((p) => nameKey(p.name) === key) : [];
  if (exact.length > 1) return out("several_same_name", `found title "${title}" for ${names}; ${exact.length} people on file have that name`, exact);
  const p = exact[0];
  if (p) {
    const on = p.title?.trim() ?? "";
    if (!on || on.toLowerCase() === "not verified") return out("title_blank", `found title "${title}" meant for ${label(p)}, whose title is blank on file`, [p]);
    if (sameFieldValue("company_name", on, title)) return out("title_same", `found title "${title}" for ${label(p)}, who already has this title`, [p]);
    return out("title_differs", `found title "${title}" for ${label(p)}; on file "${on}"`, [p]);
  }
  const close = roster.filter((x) => closeName(x.name, names));
  if (close.length) return out("close_name", `found title "${title}" for ${names}, not on file by that name; could be ${listed(close.map(label))}`, close);
  return out("name_not_on_file", `found title "${title}" for ${names}, who is not among the ${roster.length} people on file`);
}
