/**
 * ROUND 179.1 — drain the research queue (12-16-2026: 1,333 values found and never applied while complete is 534 of 2,810).
 *
 * Every QUEUED candidate is judged by the round's rules, in this order, and nothing else:
 *   1. GONE        — its company is not on file, archived, or merged away            -> rejected, reason recorded
 *   2. SAME        — the value equals what is on file (the ledger calls it a confirmation) -> rejected, reason recorded
 *   3. DUPLICATE   — another queued candidate for the same company and kind carries the same value -> rejected, reason names the one kept
 *   4. AUTO-APPLY  — only when ALL hold: kind phone / address / city / state / country / website / company_name (-> legal_name);
 *                    the field on the company is BLANK; source_type own_site / own_social / registry / linkedin; evidence_url
 *                    (source_url) present AND its registrable host is the company's own website or domain. Written through the
 *                    owner's one apply path (decideQueueCandidate: fill-blank, 409 on a filled field, history row).
 *   5. anything else stays QUEUED, untouched, and is counted by the reason it needs the owner's eye.
 * Never applied without evidence_url, never over a non-blank field, never deleted (a rejection is a ledger row with its reason).
 * dry_run (the default) changes nothing and returns the same counts.
 */
import type pg from "pg";
import { z } from "zod";
import { sameFieldValue, hostOf } from "./contact-match.rules.js";
import { sameLegalName } from "./legal-name.rules.js";
import { decideQueueCandidate, KIND_COLUMN, QueueDecideError } from "./research-ledger.service.js";
import { contactsCompleteness } from "./contacts-export.service.js";

export const drainBody = z.object({ dry_run: z.boolean().default(true) }).strict();

export const AUTO_KINDS = new Set(["phone", "address", "city", "state", "country", "website", "company_name"]);
export const AUTO_SOURCES = new Set(["own_site", "own_social", "registry", "linkedin"]);

export const REASON = {
  gone_missing: "rejected (ROUND 179.1): the company of this value is not on file",
  gone_archived: "rejected (ROUND 179.1): the company is archived",
  gone_merged: "rejected (ROUND 179.1): the company was merged away",
  same: "rejected (ROUND 179.1): same as on file — the value is already on the profile (a confirmation, nothing to write)",
  duplicate: (keep: string) => `rejected (ROUND 179.1): duplicate of queued candidate ${keep} (same company, kind and value)`,
  applied: "applied (ROUND 179.1): blank field, own source, evidence on the company's own domain",
} as const;

/** Registrable host: acme.com from https://www.shop.acme.com/x; acme.com.mx from acme.com.mx. */
export function registrable(s: unknown): string | null {
  const h = hostOf(s);
  if (!h) return null;
  const l = h.replace(/^www\./, "").split(".").filter(Boolean);
  if (l.length < 2) return null;
  const n = l.length;
  const twoPart = n >= 3 && ["com", "net", "co", "org", "gob", "gov", "edu", "ac"].includes(l[n - 2]!) && l[n - 1]!.length === 2;
  return (twoPart ? l.slice(n - 3) : l.slice(n - 2)).join(".");
}

export type DrainCand = { id: string; company_id: string | null; kind: string; value: string; source_type: string | null; source_url: string | null;
  score: number | null; found_at: string | null };
export type DrainCompany = { id: string; archived: boolean; merged: boolean; name: string | null; legal_name: string | null; website: string | null;
  domain: string | null; fields: Record<string, string | null> };
export type Verdict =
  | { decision: "rejected"; why: "gone" | "same" | "duplicate"; reason: string }
  | { decision: "apply"; reason: string }
  | { decision: "queued"; why: string };

const blank = (v: unknown): boolean => v == null || String(v).trim() === "" || String(v).trim().toLowerCase() === "not verified";
const onFileOf = (k: string, co: DrainCompany): string | null => k === "company_name" ? co.legal_name : (co.fields[(KIND_COLUMN as Record<string, string>)[k] ?? k] ?? null);

/** Same value as on file. A company name counts against both names (the registry's form of the trade name is a finding). */
export function sameAsOnFile(c: DrainCand, co: DrainCompany): boolean {
  if (c.kind === "company_name") return (!blank(co.legal_name) && sameLegalName(c.value, co.legal_name)) || (c.source_type !== "registry" && sameLegalName(c.value, co.name));
  if (!(c.kind in KIND_COLUMN)) return false;
  const f = onFileOf(c.kind, co);
  return !blank(f) && sameFieldValue(c.kind as Parameters<typeof sameFieldValue>[0], c.value, f);
}
const sameValue = (kind: string, a: string, b: string): boolean =>
  kind === "company_name" ? sameLegalName(a, b) : kind in KIND_COLUMN ? sameFieldValue(kind as Parameters<typeof sameFieldValue>[0], a, b) : a.trim().toLowerCase() === b.trim().toLowerCase();

/** The four auto-apply conditions; the first that fails is the reason the value waits for the owner. */
export function applyBlocker(c: DrainCand, co: DrainCompany): string | null {
  if (!AUTO_KINDS.has(c.kind)) return `kind ${c.kind}: not auto-applied (owner decides)`;
  if (!blank(onFileOf(c.kind, co))) return "field already filled with a different value (never overwritten)";
  if (!AUTO_SOURCES.has(c.source_type ?? "")) return `source ${c.source_type ?? "none"}: not own site / own social / registry / linkedin`;
  if (blank(c.source_url)) return "no evidence_url";
  const ev = registrable(c.source_url);
  const own = [registrable(co.website), registrable(co.domain)].filter((x): x is string => !!x);
  if (!own.length) return "company has no own website or domain to match the evidence against";
  if (!ev || !own.includes(ev)) return "evidence_url is not on the company's own domain";
  return null;
}

/** Rank inside a duplicate group: the one kept is the one that could be applied, then the higher score, then the earlier find. */
const rank = (c: DrainCand, co: DrainCompany): [number, number, string, string] =>
  [applyBlocker(c, co) === null ? 0 : 1, -(c.score ?? -1), c.found_at ?? "9999", c.id];
const before = (a: [number, number, string, string], b: [number, number, string, string]): boolean => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]!;
  return false;
};

/** Judge every queued candidate at once (pure: no database). */
export function judge(cands: DrainCand[], companies: Map<string, DrainCompany>): Map<string, Verdict> {
  const out = new Map<string, Verdict>();
  const live: DrainCand[] = [];
  for (const c of cands) {
    const co = c.company_id ? companies.get(c.company_id) : undefined;
    if (!co) out.set(c.id, { decision: "rejected", why: "gone", reason: REASON.gone_missing });
    else if (co.merged) out.set(c.id, { decision: "rejected", why: "gone", reason: REASON.gone_merged });
    else if (co.archived) out.set(c.id, { decision: "rejected", why: "gone", reason: REASON.gone_archived });
    else if (sameAsOnFile(c, co)) out.set(c.id, { decision: "rejected", why: "same", reason: REASON.same });
    else live.push(c);
  }
  // Duplicates: same company + kind + value among the live queued ones; one is kept, the rest are rejected naming it.
  const groups = new Map<string, DrainCand[]>();
  for (const c of live) { const k = `${c.company_id}|${c.kind}`; groups.set(k, [...(groups.get(k) ?? []), c]); }
  const kept: DrainCand[] = [];
  for (const g of groups.values()) {
    const clusters: DrainCand[][] = [];
    for (const c of g) { const cl = clusters.find((x) => sameValue(c.kind, x[0]!.value, c.value)); if (cl) cl.push(c); else clusters.push([c]); }
    for (const cl of clusters) {
      const co = companies.get(cl[0]!.company_id!)!;
      let best = cl[0]!;
      for (const c of cl) if (before(rank(c, co), rank(best, co))) best = c;
      kept.push(best);
      for (const c of cl) if (c !== best) out.set(c.id, { decision: "rejected", why: "duplicate", reason: REASON.duplicate(best.id) });
    }
  }
  // Two different values for one blank field: only the best-ranked may fill it; the other waits (the field is no longer blank).
  const filled = new Set<string>();
  kept.sort((a, b) => (before(rank(a, companies.get(a.company_id!)!), rank(b, companies.get(b.company_id!)!)) ? -1 : 1));
  for (const c of kept) {
    const co = companies.get(c.company_id!)!;
    const blocker = applyBlocker(c, co);
    const slot = `${c.company_id}|${c.kind}`;
    if (blocker) out.set(c.id, { decision: "queued", why: blocker });
    else if (filled.has(slot)) out.set(c.id, { decision: "queued", why: "another value for the same blank field was applied first (owner decides between them)" });
    else { filled.add(slot); out.set(c.id, { decision: "apply", reason: REASON.applied }); }
  }
  return out;
}

export type DrainResult = { dry_run: boolean; queued_before: number; queued_after: number;
  applied: number; applied_by_kind: Record<string, number>;
  rejected: number; rejected_same: number; rejected_duplicate: number; rejected_gone: number;
  still_queued: number; still_queued_by_reason: Record<string, number>; apply_refused: Record<string, number>;
  complete_before: number; complete_after: number; total_live: number };

export async function drainQueue(c: pg.PoolClient, uid: string, opts: z.infer<typeof drainBody>): Promise<DrainResult> {
  const cands = (await c.query<DrainCand>(
    `SELECT id::text, company_id::text, kind, value, source_type, source_url, score, found_at::text
       FROM perfume.research_candidates WHERE decision = 'queued' ORDER BY id`)).rows;
  const ids = [...new Set(cands.map((x) => x.company_id).filter((x): x is string => !!x))];
  const cols = [...new Set(Object.values(KIND_COLUMN))].filter((x) => x !== "legal_name");
  const companies = new Map<string, DrainCompany>();
  if (ids.length) {
    for (const r of (await c.query<Record<string, string | boolean | null>>(
      `SELECT id::text, archived_at IS NOT NULL AS archived, merged_into_id IS NOT NULL AS merged, name, legal_name, domain, ${cols.join(", ")}
         FROM perfume.contact_companies WHERE id = ANY($1::uuid[])`, [ids])).rows) {
      const fields: Record<string, string | null> = {};
      for (const k of cols) fields[k] = (r[k] as string | null) ?? null;
      companies.set(String(r.id), { id: String(r.id), archived: !!r.archived, merged: !!r.merged, name: r.name as string | null, legal_name: r.legal_name as string | null,
        website: (r.website as string | null) ?? null, domain: (r.domain as string | null) ?? null, fields });
    }
  }
  const before0 = await contactsCompleteness(c, {});
  const verdicts = judge(cands, companies);
  const res: DrainResult = { dry_run: opts.dry_run, queued_before: cands.length, queued_after: 0, applied: 0, applied_by_kind: {}, rejected: 0,
    rejected_same: 0, rejected_duplicate: 0, rejected_gone: 0, still_queued: 0, still_queued_by_reason: {}, apply_refused: {},
    complete_before: before0.complete, complete_after: before0.complete, total_live: before0.total_live };
  const wait = (why: string) => { res.still_queued++; res.still_queued_by_reason[why] = (res.still_queued_by_reason[why] ?? 0) + 1; };
  for (const cand of cands) {
    const v = verdicts.get(cand.id)!;
    if (v.decision === "queued") { wait(v.why); continue; }
    if (v.decision === "rejected") {
      res.rejected++;
      if (v.why === "same") res.rejected_same++; else if (v.why === "duplicate") res.rejected_duplicate++; else res.rejected_gone++;
      if (!opts.dry_run) await decideQueueCandidate(c, uid, cand.id, { decision: "rejected", reason: v.reason });
      continue;
    }
    // apply: the owner's one apply path, each in its own savepoint — a refusal leaves the value queued and is counted, never forced.
    if (opts.dry_run) { res.applied++; res.applied_by_kind[cand.kind] = (res.applied_by_kind[cand.kind] ?? 0) + 1; continue; }
    await c.query("SAVEPOINT drain_one");
    try {
      const r = await decideQueueCandidate(c, uid, cand.id, { decision: "applied", reason: v.reason });
      await c.query("RELEASE SAVEPOINT drain_one");
      res.applied++; res.applied_by_kind[cand.kind] = (res.applied_by_kind[cand.kind] ?? 0) + 1;
      if (!r.wrote) res.apply_refused["applied without a write (already equal)"] = (res.apply_refused["applied without a write (already equal)"] ?? 0) + 1;
    } catch (e) {
      await c.query("ROLLBACK TO SAVEPOINT drain_one");
      if (!(e instanceof QueueDecideError)) throw e;
      const why = `apply refused: ${e.code}`;
      res.apply_refused[why] = (res.apply_refused[why] ?? 0) + 1;
      wait(why);
    }
  }
  res.queued_after = res.still_queued;
  if (!opts.dry_run) res.complete_after = (await contactsCompleteness(c, {})).complete;
  return res;
}
