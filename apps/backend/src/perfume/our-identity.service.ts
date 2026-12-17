/**
 * ROUND 180.3c — our own phone / e-mail / domain is never written onto a counterparty (rule R0b, gateOurOwnValue in
 * contact-match.rules.ts). The rule module holds no identity; it is tenant config: perfume.settings rules -> our_identity
 * (seeded by migration 202617940900, edited by the owner through PUT /api/v1/perfume/rules). READ-ONLY.
 * Every write path asks it: decideQueueCandidate (and the drain through it), engineFillBlank, the drain's judge, mail-fill.
 */
import type pg from "pg";
import { gateOurOwnValue, type OurIdentity } from "./contact-match.rules.js";

type Db = Pick<pg.PoolClient, "query">;
export type { OurIdentity };
export const NO_IDENTITY: OurIdentity = { phones: [], emails: [], domains: [] };

const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()) : []);
export async function loadOurIdentity(c: Db): Promise<OurIdentity> {
  const v = (await c.query<{ v: Record<string, unknown> | null }>(`SELECT rules->'our_identity' AS v FROM perfume.settings WHERE id = 1`)).rows[0]?.v;
  return v && typeof v === "object" ? { phones: list(v.phones), emails: list(v.emails), domains: list(v.domains) } : NO_IDENTITY;
}

/** The ledger / field kind as the rule knows it: phones, e-mails, a website. Everything else is not policed. */
const ruleKind = (kind: string): string | null => (/phone/.test(kind) ? "phone" : /email/.test(kind) ? "email" : kind === "website" || kind === "domain" ? "website" : null);

/** Pure: null when the value may be written, else why it is ours. */
export function ourOwnRefusal(kind: string, value: unknown, ours: OurIdentity): string | null {
  const k = ruleKind(kind); if (!k) return null;
  const v = gateOurOwnValue(k, value, ours, { decision: "applied", reason: "", rule: "ours" } as Parameters<typeof gateOurOwnValue>[3]);
  return v.decision === "rejected" ? v.reason : null;
}
export async function ourOwnRefusalFor(c: Db, kind: string, value: unknown): Promise<string | null> {
  return ruleKind(kind) ? ourOwnRefusal(kind, value, await loadOurIdentity(c)) : null;
}
