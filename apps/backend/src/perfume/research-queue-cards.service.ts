/**
 * PERFUME — "Needs your eye" grouped by company (ROUND 167.1).
 *
 * Owner 12-14-2026 16:34 CT: "for needs my eye, you put different lines for address, that is stupid." One row per field made
 * Vanity Trading Inc. five rows (State, City, Address, Phone, Country), and its phone row asked about "732-515-9357" against
 * "+1 (732) 515-9357" — the same number.
 *
 * The queue is now one CARD per company:
 *   · the address parts (address, city, state, zip, country) are ONE line, written the way an address is written, with the
 *     address on file beside it;
 *   · then phones (one line per number; the same number in two formats is one line), website, social pages, people, other.
 *   · a value that is the value on file written another way (sameAsOnFile) is never shown — it is not a question.
 * Cards: highest score first, then the company missing the most (phone / address / website / a person), then name.
 * Every line carries the candidate ids behind it; the screen decides them with the existing decide route.
 */
import type pg from "pg";
import { z } from "zod";
import { sameFieldValue } from "./contact-match.rules.js";
import { isWritten, loadOnProfiles, type OnProfile } from "./research-reconcile.service.js";

type Db = Pick<pg.PoolClient, "query">;

export const ADDRESS_KINDS = ["address", "city", "state", "zip", "country"] as const;
const SOCIAL = ["website", "facebook", "instagram", "linkedin"] as const;
export type LineGroup = "address" | "phone" | "website" | "facebook" | "instagram" | "linkedin" | "people" | "other";
const GROUP_ORDER: LineGroup[] = ["address", "phone", "website", "facebook", "instagram", "linkedin", "people", "other"];

export type CardRow = { id: string; company_id: string | null; company: string | null; kind: string; value: string; source_type: string;
  source_url: string; score: number | null; reason: string | null };
export type CardLine = { group: LineGroup; kinds: string[]; found: string; on_file: string | null; conflict: boolean; can_apply: boolean;
  candidate_ids: string[]; score: number | null; sources: Array<{ source_type: string; source_url: string }>; reasons: string[] };
export type QueueCard = { company_id: string | null; company: string | null; score: number | null; missing: string[]; values: number; lines: CardLine[] };
export type CardsResult = { cards_total: number; values_total: number; same_as_on_file_hidden: number; cards: QueueCard[] };

const blank = (v: unknown): boolean => v == null || String(v).trim() === "";
const txt = (v: unknown): string => (blank(v) ? "" : String(v).trim());
const groupOf = (kind: string): LineGroup =>
  (ADDRESS_KINDS as readonly string[]).includes(kind) ? "address" : kind === "phone" ? "phone" : (SOCIAL as readonly string[]).includes(kind)
    ? (kind as LineGroup) : kind === "person_name" || kind === "person_title" ? "people" : "other";
// ROUND 175.1: a found company name applies to the LEGAL name (fill-blank), never to the trade name.
const APPLIABLE = new Set<string>(["phone", "address", "city", "state", "country", "website", "facebook", "instagram", "linkedin", "company_name"]);

/** An address written the way it is written: "125 New Field Ave, Edison, NJ 08837, USA". */
export function addressLine(p: Partial<Record<(typeof ADDRESS_KINDS)[number], unknown>>): string {
  const stateZip = [txt(p.state), txt(p.zip)].filter(Boolean).join(" ");
  return [txt(p.address), txt(p.city), stateZip, txt(p.country)].filter(Boolean).join(", ");
}

/** Pure: the queued rows (already joined to their company's profile) -> cards. Rows the profile already holds are dropped. */
export function buildCards(rows: ReadonlyArray<CardRow>, profiles: ReadonlyMap<string, OnProfile>): { cards: QueueCard[]; hidden: number } {
  let hidden = 0;
  const byCompany = new Map<string, CardRow[]>();
  for (const r of rows) {
    const on = r.company_id ? profiles.get(r.company_id) : undefined;
    if (on && isWritten({ id: r.id, kind: r.kind, value: r.value, source_type: r.source_type }, on)) { hidden += 1; continue; }
    const key = r.company_id ?? `none:${r.company ?? ""}`;
    (byCompany.get(key) ?? byCompany.set(key, []).get(key)!).push(r);
  }
  const cards: QueueCard[] = [];
  for (const list of byCompany.values()) {
    const first = list[0]!;
    const on = first.company_id ? profiles.get(first.company_id) : undefined;
    const f = (on?.fields ?? {}) as Record<string, unknown>;
    const lines: CardLine[] = [];
    const line = (group: LineGroup, rs: CardRow[], found: string, onFile: string | null): CardLine => ({
      group, kinds: [...new Set(rs.map((r) => r.kind))], found, on_file: onFile || null, conflict: false,
      can_apply: rs.every((r) => APPLIABLE.has(r.kind) && !!r.company_id), candidate_ids: rs.map((r) => r.id),
      score: rs.reduce<number | null>((m, r) => (r.score == null ? m : m == null ? r.score : Math.max(m, r.score)), null),
      sources: [...new Map(rs.map((r) => [`${r.source_type}|${r.source_url}`, { source_type: r.source_type, source_url: r.source_url }])).values()],
      reasons: [...new Set(rs.map((r) => txt(r.reason)).filter(Boolean))] });
    // Address: ONE line. Each part keeps its distinct found values (two different streets show as "a / b").
    const addr = list.filter((r) => groupOf(r.kind) === "address");
    if (addr.length) {
      const part = (k: string) => [...new Map(addr.filter((r) => r.kind === k).map((r) => [txt(r.value).toLowerCase(), txt(r.value)])).values()].join(" / ");
      const found = addressLine({ address: part("address"), city: part("city"), state: part("state"), zip: part("zip"), country: part("country") });
      const l = line("address", addr, found, addressLine({ address: f.address, city: f.city, state: f.state, zip: f.zip, country: f.country }));
      l.conflict = addr.some((r) => !blank(f[r.kind]));
      lines.push(l);
    }
    // Every other group: one line per distinct value (the same value in two formats is one line).
    for (const group of GROUP_ORDER.slice(1)) {
      const rs = list.filter((r) => groupOf(r.kind) === group);
      const buckets: CardRow[][] = [];
      for (const r of rs) {
        const b = buckets.find((x) => x[0]!.kind === r.kind && sameFieldValue((r.kind === "person_title" ? "company_name" : r.kind) as Parameters<typeof sameFieldValue>[0], x[0]!.value, r.value)
          || (x[0]!.kind === r.kind && txt(x[0]!.value).toLowerCase() === txt(r.value).toLowerCase()));
        if (b) b.push(r); else buckets.push([r]);
      }
      for (const b of buckets) {
        const kind = b[0]!.kind;
        const onFile = group === "phone" ? [txt(f.phone), ...(on?.other_phones ?? []).map(txt)].filter(Boolean).join(" · ")
          : group === "people" ? (on?.people ?? []).map((p) => txt(p.name)).filter(Boolean).join(" · ")
          : kind === "company_name" ? txt(f.legal_name) : txt(f[kind]);
        const l = line(group, b, txt(b[0]!.value), onFile);
        l.conflict = kind === "company_name" ? !blank(f.legal_name)
          : group !== "people" && group !== "other" && !blank(group === "phone" ? f.phone : f[kind]);
        if (kind === "company_name" && !blank(f.legal_name)) l.can_apply = false;   // a legal name on file is never replaced
        lines.push(l);
      }
    }
    const has = { phone: !blank(f.phone) || (on?.other_phones ?? []).length > 0, address: !blank(f.address), website: !blank(f.website),
      person: (on?.people ?? []).some((p) => txt(p.name).split(/\s+/).length >= 2) };
    cards.push({ company_id: first.company_id, company: first.company, values: list.length, lines,
      score: lines.reduce<number | null>((m, l) => (l.score == null ? m : m == null ? l.score : Math.max(m, l.score)), null),
      missing: Object.entries(has).filter(([, v]) => !v).map(([k]) => k) });
  }
  cards.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.missing.length - a.missing.length || (a.company ?? "").localeCompare(b.company ?? ""));
  return { cards, hidden };
}

export const cardsQuery = z.object({
  decision: z.enum(["queued", "rejected"]).default("queued"),
  limit: z.coerce.number().int().min(1).max(500).default(200),
  offset: z.coerce.number().int().min(0).default(0),
  q: z.string().trim().max(200).optional(),
});
const MAX_ROWS = 20000;

/**
 * The queued (or rejected) candidates as company cards (owner only; read only).
 * D5 (owner 12-14 16:52 CT): a company appears ONCE, in ONE tab. Values of an archived, merged or deleted company drop off.
 * Rejected is a history: a company that still has a queued value is shown under Needs your eye only, never also under Rejected.
 */
export const LIVE_COMPANY_SQL = `(rc.company_id IS NULL OR (co.id IS NOT NULL AND co.archived_at IS NULL AND co.merged_into_id IS NULL))`;
export const NOT_QUEUED_SQL = `NOT EXISTS (SELECT 1 FROM perfume.research_candidates q WHERE q.company_id = rc.company_id AND q.decision = 'queued')`;
export async function listQueueCards(c: Db, x: z.infer<typeof cardsQuery>): Promise<CardsResult> {
  const args: unknown[] = [x.decision];
  let where = `rc.decision = $1 AND ${LIVE_COMPANY_SQL}${x.decision === "rejected" ? ` AND (rc.company_id IS NULL OR ${NOT_QUEUED_SQL})` : ""}`;
  if (x.q) { args.push(`%${x.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`); where += ` AND (co.name ILIKE $2 OR co.legal_name ILIKE $2 OR rc.value ILIKE $2)`; }
  args.push(MAX_ROWS);
  const rows = (await c.query<CardRow>(
    `SELECT rc.id::text, rc.company_id::text, co.name AS company, rc.kind, rc.value, rc.source_type, rc.source_url, rc.score, rc.reason
       FROM perfume.research_candidates rc LEFT JOIN perfume.contact_companies co ON co.id = rc.company_id
      WHERE ${where}
      ORDER BY rc.score DESC NULLS LAST, rc.found_at DESC, rc.id
      LIMIT $${args.length}`, args)).rows;
  const profiles = await loadOnProfiles(c, rows.flatMap((r) => (r.company_id ? [r.company_id] : [])));
  const { cards, hidden } = buildCards(rows, profiles);
  return { cards_total: cards.length, values_total: cards.reduce((n, k) => n + k.values, 0), same_as_on_file_hidden: hidden,
    cards: cards.slice(x.offset, x.offset + x.limit) };
}
