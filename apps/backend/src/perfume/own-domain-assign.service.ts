/**
 * PERFUME — own domain is certain: written, never queued (ROUND 172.1a + 172.1c, owner law 12-14 16:45 CT).
 *
 *  a. An email-named record (a company named after one email, status "pending") whose email host is ONE live company's own domain
 *     (ownDomainCompany() in contact-match.rules.ts) is assigned to that company — assignPeopleToCompany(), the same write as the owner's
 *     assign: the record merges in, its origins and history kept.
 *  c. A phone card on no company with an email at ONE live company's own domain is assigned to that company (assignPhoneContacts).
 *     A card whose email is a business host no company owns becomes a company named from the card's own company text — NEVER from the
 *     domain — with that host as its domain; the next cards of the same host then join it. A card with no company text is left.
 *
 * It runs when Sort contacts is opened (sortQueue), before any suggestion is made, so an own-domain email is never shown as a question.
 * dry_run (POST /contacts/own-domain-assign) returns the same plan and writes nothing. Nothing is deleted.
 */
import type pg from "pg";
import { z } from "zod";
import { isProviderDomain, ownDomainCompany, ownHostIndex } from "./contact-match.rules.js";
import { assignPhoneContacts } from "./company-people.service.js";
import { assignPeopleToCompany } from "./leaked-emails.service.js";
import { logEvent } from "./leads.events.js";
import { newCompany } from "./sort-contacts.service.js";

type Q = pg.PoolClient;

export type CardIn = { id: string; name: string | null; company_text: string | null; emails: string[] };
export type PendingIn = { id: string; email: string | null };
export type OwnDomainPlan = {
  people: Array<{ person_id: string; email: string; company_id: string }>;
  cards: Array<{ card_id: string; email: string; company_id: string }>;
  create: Array<{ host: string; name: string; card_ids: string[] }>;
};

const hostOfEmail = (e: string) => e.split("@")[1]?.toLowerCase().trim().replace(/^www\./, "") ?? "";
/** A company name as written on the card: real words, not an email, not a domain, not just the person's name. */
export function cardCompanyName(card: Pick<CardIn, "name" | "company_text">): string | null {
  const t = (card.company_text ?? "").trim().replace(/\s+/g, " ");
  if (!t || t.includes("@") || /^[\w-]+(\.[\w-]+)+$/.test(t) || !/[a-z].*[a-z]/i.test(t)) return null;
  if ((card.name ?? "").trim().toLowerCase() === t.toLowerCase()) return null;
  return t.slice(0, 200);
}

/** Pure: who goes where. */
export function planOwnDomain(ix: ReadonlyMap<string, ReadonlyArray<string>>, pending: ReadonlyArray<PendingIn>, cards: ReadonlyArray<CardIn>): OwnDomainPlan {
  const plan: OwnDomainPlan = { people: [], cards: [], create: [] };
  for (const p of pending) {
    const co = p.email ? ownDomainCompany(p.email, ix) : null;
    if (co) plan.people.push({ person_id: p.id, email: p.email!, company_id: co });
  }
  const byHost = new Map<string, { name: string; card_ids: string[] }>();
  for (const c of cards) {
    const mails = c.emails.map((e) => e.toLowerCase().trim()).filter((e) => e.includes("@"));
    const hit = mails.map((e) => [e, ownDomainCompany(e, ix)] as const).find(([, co]) => co);
    if (hit) { plan.cards.push({ card_id: c.id, email: hit[0], company_id: hit[1]! }); continue; }
    const biz = mails.find((e) => !isProviderDomain(hostOfEmail(e)) && !(ix.get(hostOfEmail(e))?.length));
    if (!biz) continue;
    const host = hostOfEmail(biz);
    const g = byHost.get(host);
    if (g) { g.card_ids.push(c.id); continue; }
    const name = cardCompanyName(c);
    if (name) byHost.set(host, { name, card_ids: [c.id] });
  }
  for (const [host, g] of byHost) plan.create.push({ host, ...g });
  return plan;
}

export const ownDomainBody = z.object({ dry_run: z.boolean().default(true) }).strict();
export type OwnDomainResult = { dry_run: boolean; people_assigned: number; cards_assigned: number; companies_created: number; cards_on_created: number; plan: OwnDomainPlan };

export async function autoAssignOwnDomain(c: Q, uid: string, opts: { dry_run: boolean }): Promise<OwnDomainResult> {
  const companies = (await c.query<{ id: string; domain: string | null; website: string | null; emails: string[] }>(
    `SELECT co.id::text, co.domain, co.website,
            coalesce(array_agg(e) FILTER (WHERE e IS NOT NULL), '{}') AS emails
       FROM perfume.contact_companies co
       LEFT JOIN perfume.contact_people p ON p.company_id = co.id AND p.archived_at IS NULL
       LEFT JOIN LATERAL unnest(array_prepend(p.email, coalesce(p.other_emails, '{}'))) e ON true
      WHERE co.archived_at IS NULL AND co.merged_into_id IS NULL AND co.name NOT LIKE '%@%'
      GROUP BY co.id`)).rows;
  const ix = ownHostIndex(companies);
  const pending = (await c.query<PendingIn>(
    `SELECT p.id::text, p.email FROM perfume.contact_people p JOIN perfume.contact_companies co ON co.id = p.company_id
      WHERE p.archived_at IS NULL AND co.archived_at IS NULL AND co.merged_into_id IS NULL AND co.name LIKE '%@%' AND p.email IS NOT NULL`)).rows;
  const cards = (await c.query<CardIn>(
    `SELECT id::text, name, company_text, coalesce(emails, '{}') AS emails FROM perfume.phone_contacts
      WHERE archived_at IS NULL AND assigned_person_id IS NULL AND coalesce(array_length(emails, 1), 0) > 0`)).rows;
  const plan = planOwnDomain(ix, pending, cards);
  const out: OwnDomainResult = { dry_run: opts.dry_run, people_assigned: plan.people.length, cards_assigned: plan.cards.length,
    companies_created: plan.create.length, cards_on_created: plan.create.reduce((n, g) => n + g.card_ids.length, 0), plan };
  if (opts.dry_run) return out;
  const group = <T extends { company_id: string }>(xs: T[]) => xs.reduce((m, x) => m.set(x.company_id, [...(m.get(x.company_id) ?? []), x]), new Map<string, T[]>());
  for (const [co, xs] of group(plan.people)) await assignPeopleToCompany(c, uid, xs.map((x) => x.person_id), co);
  for (const [co, xs] of group(plan.cards)) await assignPhoneContacts(c, uid, xs.map((x) => x.card_id), co);
  for (const g of plan.create) {
    const id = await newCompany(c, uid, g.name, "customer", false);
    await c.query(`UPDATE perfume.contact_companies SET domain = coalesce(nullif(domain, ''), $2), updated_at = now() WHERE id = $1::uuid`, [id, g.host]);
    await assignPhoneContacts(c, uid, g.card_ids, id);
    await logEvent(c, uid, { entity: "company", entity_id: id, company_id: id, action: "created_from_phone_card",
      detail: { name_from: "the card's company text", host: g.host, cards: g.card_ids.length, rule: "ROUND 172.1c" } });
  }
  return out;
}
