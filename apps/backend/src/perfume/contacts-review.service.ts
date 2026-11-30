/**
 * Contacts review workbook (owner 2026-11-29 17:53 CT): "i want in one excel again a new one, one tab for my emails contacts, one for my
 * telephone contacts and one for leaked emails. the recommended comapny etc the same thing but here i will organize in the excel and then
 * upload to replace ... in another tab for the removed contacts from cel and one for remvoed from emails. so i can check those again. but
 * i want ot be able to have all lists by contact info name, recomendation, telephone email, domain".
 *
 * The download (Leads › Excel) carries, besides the company/person sheets the upload already edits:
 *   · Phone contacts          — every live phone contact, its recommended company, and an "Assign to company ID" the owner fills;
 *   · Removed from phone      — the phone contacts he deleted, Action "Put back" to bring one back;
 *   · Removed from emails     — the companies deleted from the contacts, Action "Put back" to bring one back.
 * Every recommendation is only a suggestion (owner 16:13 CT "recommend, but not assigned automatically"): nothing moves unless the owner
 * writes the company ID in the file and uploads it — and the upload still shows every move before Apply.
 */
import type pg from "pg";
import type ExcelJS from "exceljs";
import { FREE_MAIL_LIST } from "./free-mail.js";
import { assignPhoneContacts, movePerson } from "./company-people.service.js";
import { archivePhoneContacts, markPhoneContactAssigned, restorePhoneContacts } from "./phone-contacts.service.js";
import { restoreContacts } from "./contact-delete.service.js";

type Q = Pick<pg.PoolClient, "query">;

/** A one-word generic name matches every perfume mailbox: never recommended (same rule as Emails without a company name). */
const GENERIC_SQL = `'^(perfumes?|parfums?|perfumeria|perfumerie|fragrances?|cosmetics?|beauty|dutyfree|trading|wholesale|store|shop)$'`;

export type PhoneReviewRow = { phone_contact_id: string; name: string | null; company_text: string | null; phones: string | null; emails: string | null;
  domain: string | null; country: string | null; section: string | null; books: string | null; rec_company: string | null; rec_company_id: string | null;
  rec_match: number | null; removed_on: string | null; why_removed: string | null };
export type RemovedCompanyRow = { deleted_company_id: string; company: string; role: string | null; people: number; emails: string | null; phones: string | null;
  domain: string | null; removed_on: string | null; why_removed: string | null };
export type PersonRec = { rec_company: string; rec_company_id: string; rec_match: number };

/** Phone contacts (live or deleted) with the closest company on file: the same web domain as one of its addresses (100%), else the
 *  closest name to the company written in the phone or the person's name (pg_trgm >= 0.5). Set-based (one indexed join per key):
 *  measured on prod 2026-11-30 — the per-row LATERAL took 66 s for the people, this shape 22 s. */
export async function phoneReviewRows(c: Q, removed: boolean): Promise<PhoneReviewRow[]> {
  await c.query(`SELECT set_config('pg_trgm.similarity_threshold', '0.5', true)`);
  return (await c.query<PhoneReviewRow>(
    `WITH pc AS (
       SELECT x.*, lower(coalesce(x.company_text, '')) AS ck, lower(coalesce(x.name, '')) AS nk,
              (SELECT split_part(lower(e), '@', 2) FROM unnest(x.emails) e
                WHERE split_part(lower(e), '@', 2) <> '' AND NOT (split_part(lower(e), '@', 2) = ANY ($1::text[])) LIMIT 1) AS work_domain
         FROM perfume.phone_contacts x
        WHERE ${removed ? "x.archived_at IS NOT NULL" : "x.archived_at IS NULL AND x.assigned_person_id IS NULL"}),
     cand AS (
       SELECT pc.id AS pid, cc.id, cc.name, 1.0::float8 AS sim FROM pc
         JOIN perfume.contact_companies cc ON cc.domain = pc.work_domain AND cc.archived_at IS NULL AND cc.name NOT LIKE '%@%'
       UNION ALL
       SELECT pc.id, cc.id, cc.name, similarity(cc.name_key, pc.ck)::float8 FROM pc
         JOIN perfume.contact_companies cc ON cc.archived_at IS NULL AND cc.name_key % pc.ck AND cc.name NOT LIKE '%@%' AND cc.name_key !~ ${GENERIC_SQL}
        WHERE length(pc.ck) >= 3
       UNION ALL
       SELECT pc.id, cc.id, cc.name, similarity(cc.name_key, pc.nk)::float8 FROM pc
         JOIN perfume.contact_companies cc ON cc.archived_at IS NULL AND cc.name_key % pc.nk AND cc.name NOT LIKE '%@%' AND cc.name_key !~ ${GENERIC_SQL}
        WHERE length(pc.nk) >= 3),
     rec AS (SELECT DISTINCT ON (pid) pid, id, name, sim FROM cand WHERE sim >= 0.5 ORDER BY pid, sim DESC, name)
     SELECT pc.id::text AS phone_contact_id, pc.name, pc.company_text, array_to_string(pc.phones, '; ') AS phones, array_to_string(pc.emails, '; ') AS emails,
            coalesce(pc.work_domain, (SELECT split_part(lower(e), '@', 2) FROM unnest(pc.emails) e LIMIT 1)) AS domain,
            pc.country, pc.section, pc.books,
            rec.name AS rec_company, rec.id::text AS rec_company_id, CASE WHEN rec.id IS NULL THEN NULL ELSE round(rec.sim * 100)::int END AS rec_match,
            to_char(pc.archived_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS removed_on, pc.archive_reason AS why_removed
       FROM pc LEFT JOIN rec ON rec.pid = pc.id
      ORDER BY lower(coalesce(pc.name, pc.company_text, '')), pc.id`, [FREE_MAIL_LIST])).rows;
}

/** The companies deleted from the contacts (not merged into another — a merge kept everything on the company that stayed). */
export async function removedCompanyRows(c: Q): Promise<RemovedCompanyRow[]> {
  return (await c.query<RemovedCompanyRow>(
    `SELECT co.id::text AS deleted_company_id, co.name AS company, co.role,
            (SELECT count(*)::int FROM perfume.contact_people p WHERE p.company_id = co.id) AS people,
            (SELECT string_agg(DISTINCT p.email, '; ') FROM perfume.contact_people p WHERE p.company_id = co.id AND p.email IS NOT NULL) AS emails,
            (SELECT string_agg(DISTINCT ph, '; ') FROM perfume.contact_people p, unnest(p.phones) ph WHERE p.company_id = co.id) AS phones,
            co.domain, to_char(co.archived_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD') AS removed_on,
            (SELECT coalesce(e.detail->>'how', e.action) FROM perfume.lead_events e WHERE e.company_id = co.id AND e.action IN ('deleted', 'archived_in_excel', 'archived_removed_check', 'archived')
              ORDER BY e.created_at DESC LIMIT 1) AS why_removed
       FROM perfume.contact_companies co
      WHERE co.archived_at IS NOT NULL AND co.merged_into_id IS NULL
      ORDER BY co.archived_at DESC, lower(co.name)`)).rows;
}

/** For each person on file: the closest OTHER company by the same web domain (100%), or by the person's name or mailbox name (pg_trgm >= 0.5). */
export async function personRecommendations(c: Q): Promise<Map<string, PersonRec>> {
  await c.query(`SELECT set_config('pg_trgm.similarity_threshold', '0.5', true)`);
  const rows = (await c.query<{ person_id: string; rec_company: string; rec_company_id: string; rec_match: number }>(
    `WITH k AS (
       SELECT p.id AS pid, p.company_id AS own_id, lower(coalesce(p.name, '')) AS nk,
              lower(btrim(regexp_replace(split_part(coalesce(p.email, ''), '@', 1), '[^A-Za-z]+', ' ', 'g'))) AS bk,
              nullif(split_part(lower(coalesce(p.email, '')), '@', 2), '') AS dom
         FROM perfume.contact_people p JOIN perfume.contact_companies own ON own.id = p.company_id AND own.archived_at IS NULL
        WHERE p.archived_at IS NULL),
     cand AS (
       SELECT k.pid, cc.id, cc.name, 1.0::float8 AS sim FROM k
         JOIN perfume.contact_companies cc ON cc.domain = k.dom AND cc.archived_at IS NULL AND cc.id <> k.own_id AND cc.name NOT LIKE '%@%'
        WHERE k.dom IS NOT NULL AND NOT (k.dom = ANY ($1::text[]))
       UNION ALL
       SELECT k.pid, cc.id, cc.name, similarity(cc.name_key, k.nk)::float8 FROM k
         JOIN perfume.contact_companies cc ON cc.archived_at IS NULL AND cc.name_key % k.nk AND cc.id <> k.own_id AND cc.name NOT LIKE '%@%' AND cc.name_key !~ ${GENERIC_SQL}
        WHERE length(k.nk) >= 3
       UNION ALL
       SELECT k.pid, cc.id, cc.name, similarity(cc.name_key, k.bk)::float8 FROM k
         JOIN perfume.contact_companies cc ON cc.archived_at IS NULL AND cc.name_key % k.bk AND cc.id <> k.own_id AND cc.name NOT LIKE '%@%' AND cc.name_key !~ ${GENERIC_SQL}
        WHERE length(k.bk) >= 3)
     SELECT DISTINCT ON (pid) pid::text AS person_id, name AS rec_company, id::text AS rec_company_id, round(sim * 100)::int AS rec_match
       FROM cand WHERE sim >= 0.5 ORDER BY pid, sim DESC, name`, [FREE_MAIL_LIST])).rows;
  return new Map(rows.map((r) => [r.person_id, { rec_company: r.rec_company, rec_company_id: r.rec_company_id, rec_match: r.rec_match }]));
}

/** Pick-list labels (owner 2026-11-29 18:47 CT "in the assign company and person ... type jor, and it begins showing all Jorge so i can
 *  select" — Excel 365 filters a drop-down as you type). One label per live company / person, unique: "Name · City, Country", and when two
 *  still match, the first 6 characters of the ID. The upload turns a label back into its ID with the same function. */
export async function pickLabels(c: Q) {
  const cos = (await c.query<{ id: string; name: string; place: string | null }>(
    `SELECT id::text, name, nullif(concat_ws(', ', nullif(btrim(city), ''), nullif(btrim(country), '')), '') AS place
       FROM perfume.contact_companies WHERE archived_at IS NULL AND name NOT LIKE '%@%' ORDER BY lower(name), id`)).rows;
  const ppl = (await c.query<{ id: string; who: string; company_id: string; company: string }>(
    `SELECT p.id::text, coalesce(nullif(btrim(p.name), ''), p.email, array_to_string(p.phones, ' ')) AS who, co.id::text AS company_id, co.name AS company
       FROM perfume.contact_people p JOIN perfume.contact_companies co ON co.id = p.company_id AND co.archived_at IS NULL
      WHERE p.archived_at IS NULL AND coalesce(nullif(btrim(p.name), ''), p.email) IS NOT NULL ORDER BY lower(coalesce(p.name, p.email)), p.id`)).rows;
  const uniq = <T extends { id: string }>(rows: T[], base: (r: T) => string) => {
    const count = new Map<string, number>();
    for (const r of rows) count.set(base(r).toLowerCase(), (count.get(base(r).toLowerCase()) ?? 0) + 1);
    return rows.map((r) => ({ id: r.id, label: (count.get(base(r).toLowerCase())! > 1 ? `${base(r)} #${r.id.slice(0, 6)}` : base(r)).slice(0, 250), row: r }));
  };
  const companies = uniq(cos, (r) => (r.place ? `${r.name} · ${r.place}` : r.name));
  const people = uniq(ppl, (r) => `${r.who} — ${r.company}`);
  return {
    companies, people,
    companyId: new Map(companies.map((x) => [x.label.toLowerCase(), x.id])),
    person: new Map(people.map((x) => [x.label.toLowerCase(), { person_id: x.id, company_id: x.row.company_id, company: x.row.company }])),
  };
}

export const PHONE_ACTIONS = ["Keep", "Delete", "Put back"] as const;
export const REMOVED_ACTIONS = ["Keep deleted", "Put back"] as const;

const PHONE_COLUMNS: Array<{ key: keyof PhoneReviewRow | "action" | "assign_to_company_id" | "assign_to_company" | "assign_to_person"; header: string; width: number; edit?: boolean }> = [
  { key: "phone_contact_id", header: "Phone contact ID", width: 12 },
  { key: "action", header: "Action", width: 12, edit: true },
  { key: "name", header: "Name", width: 26 },
  { key: "company_text", header: "Company in my phone", width: 26 },
  { key: "phones", header: "Phones", width: 22 },
  { key: "emails", header: "Emails", width: 28 },
  { key: "domain", header: "Domain", width: 20 },
  { key: "country", header: "Country", width: 12 },
  { key: "section", header: "Section", width: 18 },
  { key: "books", header: "Address books", width: 30 },
  { key: "rec_company", header: "Recommended company", width: 28 },
  { key: "rec_company_id", header: "Recommended company ID", width: 14 },
  { key: "rec_match", header: "Match %", width: 9 },
  { key: "assign_to_company", header: "Assign to company", width: 34, edit: true },
  { key: "assign_to_person", header: "Or assign to person", width: 34, edit: true },
  { key: "assign_to_company_id", header: "Assign to company ID", width: 16, edit: true },
];
const REMOVED_PHONE_COLUMNS = [...PHONE_COLUMNS.filter((x) => !(["assign_to_company_id", "assign_to_company", "assign_to_person"] as string[]).includes(x.key)),
  { key: "removed_on" as const, header: "Removed on", width: 12 }, { key: "why_removed" as const, header: "Why removed", width: 30 }];
const REMOVED_COMPANY_COLUMNS: Array<{ key: keyof RemovedCompanyRow | "action"; header: string; width: number; edit?: boolean }> = [
  { key: "deleted_company_id", header: "Deleted company ID", width: 12 },
  { key: "action", header: "Action", width: 14, edit: true },
  { key: "company", header: "Company", width: 32 },
  { key: "role", header: "Role", width: 12 },
  { key: "people", header: "People", width: 8 },
  { key: "emails", header: "Emails", width: 32 },
  { key: "phones", header: "Phones", width: 22 },
  { key: "domain", header: "Domain", width: 20 },
  { key: "removed_on", header: "Removed on", width: 12 },
  { key: "why_removed", header: "Why removed", width: 40 },
];

function sheet<T extends Record<string, unknown>>(wb: ExcelJS.Workbook, name: string, cols: Array<{ key: string; header: string; width: number; edit?: boolean }>,
  rows: T[], action: string, actionList: readonly string[]) {
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", xSplit: 3, ySplit: 1 }] });
  ws.columns = cols.map((x) => ({ header: x.header, key: x.key, width: x.width }));
  for (const r of rows) ws.addRow({ ...r, action });
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF14314F" } };
  cols.forEach((x, i) => { if (!x.edit) ws.getColumn(i + 1).font = { color: { argb: "FF6B7280" } }; });
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  const ai = cols.findIndex((x) => x.key === "action");
  if (ai >= 0) {
    const letter = ws.getColumn(ai + 1).letter;
    (ws as unknown as { dataValidations: { add: (range: string, v: unknown) => void } }).dataValidations.add(`${letter}2:${letter}${Math.max(rows.length + 1, 2)}`, {
      type: "list", allowBlank: true, showErrorMessage: true, formulae: [`"${actionList.join(",")}"`],
    });
  }
  return ws;
}

/** Type-to-search drop-downs: each named column points at its list on the "Pick lists" sheet. */
export function addPickValidation(ws: ExcelJS.Worksheet, colIndex: number, rows: number, list: "companies" | "people", size: number) {
  const letter = ws.getColumn(colIndex).letter;
  const src = list === "companies" ? "A" : "B";
  (ws as unknown as { dataValidations: { add: (range: string, v: unknown) => void } }).dataValidations.add(`${letter}2:${letter}${Math.max(rows + 1, 2) + 500}`, {
    type: "list", allowBlank: true, showErrorMessage: false, formulae: [`'Pick lists'!$${src}$2:$${src}$${Math.max(size, 1) + 1}`],
  });
}

/** The "Pick lists" sheet: every company (A) and every person (B) as the drop-downs show them. */
export function addPickListsSheet(wb: ExcelJS.Workbook, labels: Awaited<ReturnType<typeof pickLabels>>) {
  const ws = wb.addWorksheet("Pick lists");
  ws.getCell(1, 1).value = "Companies (name · city, country)"; ws.getCell(1, 2).value = "People (name — company)";
  ws.getRow(1).font = { bold: true };
  labels.companies.forEach((x, i) => { ws.getCell(i + 2, 1).value = x.label; });
  labels.people.forEach((x, i) => { ws.getCell(i + 2, 2).value = x.label; });
  ws.getColumn(1).width = 50; ws.getColumn(2).width = 50;
  return ws;
}

/** Adds the three review sheets to the contacts download. */
export async function addReviewSheets(c: Q, wb: ExcelJS.Workbook, labels: Awaited<ReturnType<typeof pickLabels>>) {
  const [phones, removedPhones, removedCompanies] = [await phoneReviewRows(c, false), await phoneReviewRows(c, true), await removedCompanyRows(c)];
  const pws = sheet(wb, "Phone contacts", PHONE_COLUMNS, phones, "Keep", PHONE_ACTIONS);
  addPickValidation(pws, PHONE_COLUMNS.findIndex((x) => x.key === "assign_to_company") + 1, phones.length, "companies", labels.companies.length);
  addPickValidation(pws, PHONE_COLUMNS.findIndex((x) => x.key === "assign_to_person") + 1, phones.length, "people", labels.people.length);
  sheet(wb, "Removed from phone", REMOVED_PHONE_COLUMNS, removedPhones, "Keep", PHONE_ACTIONS);
  sheet(wb, "Removed from emails", REMOVED_COMPANY_COLUMNS, removedCompanies, "Keep deleted", REMOVED_ACTIONS);
  return { phones: phones.length, removed_phones: removedPhones.length, removed_companies: removedCompanies.length };
}

/* ------------------------------------------------------------------ upload */

export type ReviewPlan = {
  phone_assign: Array<{ phone_contact_id: string; company_id: string }>;
  /** The phone contact IS a person already on file (picked in "Or assign to person"): linked to that person, no second person. */
  phone_link?: Array<{ phone_contact_id: string; person_id: string; company_id: string }>;
  phone_delete: string[];
  phone_restore: string[];
  person_moves: Array<{ person_id: string; company_id: string }>;
  company_restore: string[];
};
export const emptyReviewPlan = (): ReviewPlan => ({ phone_assign: [], phone_link: [], phone_delete: [], phone_restore: [], person_moves: [], company_restore: [] });

export type ReviewRow = { sheet: string; row: number; f: Record<string, string> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const act = (v: string | undefined) => {
  const t = (v ?? "").trim().toLowerCase();
  if (/put\s*back|restore|recuperar|regresar/.test(t)) return "restore" as const;
  if (/^(delete|remove|borrar|quitar|eliminar)/.test(t)) return "delete" as const;
  return "keep" as const;
};

/** Reads the Phone contacts / Removed from phone / Removed from emails rows of an upload into moves, deletes and put-backs.
 *  A company is named by its ID (the Recommended company ID copied over, or any company's ID from the download). */
export async function planReview(c: Q, rows: { phone: ReviewRow[]; removedCompanies: ReviewRow[]; personMoves: Array<{ sheet: string; row: number; person_id: string; to: string; to_name?: string }> }) {
  const plan = emptyReviewPlan();
  const problems: Array<{ sheet: string; row: number; problem: string }> = [];
  // A picked name (drop-down) wins over a typed ID; a name that is no longer a company / person on file is reported, never guessed.
  const needsLabels = rows.phone.some((r) => r.f.assign_to_company || r.f.assign_to_person) || rows.personMoves.some((m) => m.to_name);
  const labels = needsLabels ? await pickLabels(c) : null;
  for (const r of rows.phone) {
    if (r.f.assign_to_company) {
      const id = labels!.companyId.get(r.f.assign_to_company.trim().toLowerCase());
      if (id) r.f.assign_to_company_id = id; else problems.push({ sheet: r.sheet, row: r.row, problem: `"${r.f.assign_to_company}" is not a company in the pick list` });
    }
  }
  for (const m of rows.personMoves) {
    if (!m.to_name) continue;
    const id = labels!.companyId.get(m.to_name.trim().toLowerCase());
    if (id) m.to = id; else { problems.push({ sheet: m.sheet, row: m.row, problem: `"${m.to_name}" is not a company in the pick list` }); m.to = ""; }
  }
  const pcIds = rows.phone.map((r) => r.f.phone_contact_id).filter((x): x is string => Boolean(x && UUID.test(x)));
  const pcs = new Map((await c.query<{ id: string; name: string | null; archived: boolean; assigned: boolean }>(
    `SELECT id::text, name, archived_at IS NOT NULL AS archived, assigned_person_id IS NOT NULL AS assigned FROM perfume.phone_contacts WHERE id = ANY($1::uuid[])`, [pcIds])).rows.map((r) => [r.id, r]));
  const targetIds = [...rows.phone.map((r) => r.f.assign_to_company_id), ...rows.personMoves.map((m) => m.to)].filter((x): x is string => Boolean(x && UUID.test(x)));
  const companies = new Map((await c.query<{ id: string; name: string }>(
    `SELECT id::text, name FROM perfume.contact_companies WHERE id = ANY($1::uuid[]) AND archived_at IS NULL`, [targetIds])).rows.map((r) => [r.id, r.name]));
  const list: Array<{ what: string; who: string; to: string | null }> = [];
  for (const r of rows.phone) {
    const id = r.f.phone_contact_id?.toLowerCase();
    const pc = id ? pcs.get(id) : undefined;
    if (!id || !pc) { problems.push({ sheet: r.sheet, row: r.row, problem: "phone contact not found" }); continue; }
    const a = act(r.f.action);
    const to = r.f.assign_to_company_id?.trim().toLowerCase();
    if (a === "restore") { if (pc.archived) { plan.phone_restore.push(id); list.push({ what: "Put back phone contact", who: pc.name ?? id, to: null }); } continue; }
    if (a === "delete") { if (!pc.archived) { plan.phone_delete.push(id); list.push({ what: "Delete phone contact", who: pc.name ?? id, to: null }); } continue; }
    if (r.f.assign_to_person) {
      const hit = labels!.person.get(r.f.assign_to_person.trim().toLowerCase());
      if (!hit) { problems.push({ sheet: r.sheet, row: r.row, problem: `"${r.f.assign_to_person}" is not a person in the pick list` }); continue; }
      if (pc.archived || pc.assigned) { problems.push({ sheet: r.sheet, row: r.row, problem: pc.archived ? "phone contact is deleted — Put back first" : "phone contact is already assigned" }); continue; }
      plan.phone_link!.push({ phone_contact_id: id, person_id: hit.person_id, company_id: hit.company_id });
      list.push({ what: "Phone contact is this person", who: pc.name ?? id, to: `${r.f.assign_to_person}` });
      continue;
    }
    if (!to) continue;
    if (!UUID.test(to) || !companies.has(to)) { problems.push({ sheet: r.sheet, row: r.row, problem: `company ID ${to} is not a company on file` }); continue; }
    if (pc.archived || pc.assigned) { problems.push({ sheet: r.sheet, row: r.row, problem: pc.archived ? "phone contact is deleted — Put back first" : "phone contact is already assigned" }); continue; }
    plan.phone_assign.push({ phone_contact_id: id, company_id: to });
    list.push({ what: "Assign phone contact", who: pc.name ?? id, to: companies.get(to)! });
  }
  for (const m of rows.personMoves) {
    if (!m.to) continue;
    const to = m.to.trim().toLowerCase();
    if (!UUID.test(to) || !companies.has(to)) { problems.push({ sheet: m.sheet, row: m.row, problem: `company ID ${to} is not a company on file` }); continue; }
    plan.person_moves.push({ person_id: m.person_id, company_id: to });
    list.push({ what: "Move person", who: m.person_id, to: companies.get(to)! });
  }
  const delIds = rows.removedCompanies.filter((r) => act(r.f.action) === "restore").map((r) => r.f.deleted_company_id?.toLowerCase()).filter((x): x is string => Boolean(x && UUID.test(x)));
  const gone = new Map((await c.query<{ id: string; name: string }>(
    `SELECT id::text, name FROM perfume.contact_companies WHERE id = ANY($1::uuid[]) AND archived_at IS NOT NULL AND merged_into_id IS NULL`, [delIds])).rows.map((r) => [r.id, r.name]));
  for (const id of delIds) { if (gone.has(id)) { plan.company_restore.push(id); list.push({ what: "Put back company", who: gone.get(id)!, to: null }); } }
  const summary = { phone_assign: plan.phone_assign.length + (plan.phone_link?.length ?? 0), phone_delete: plan.phone_delete.length, phone_restore: plan.phone_restore.length,
    person_moves: plan.person_moves.length, company_restore: plan.company_restore.length, list: list.slice(0, 500), problems: problems.slice(0, 200), problems_total: problems.length };
  return { plan, summary };
}

/** Applies the review part of an upload inside the upload's transaction; each step on its own savepoint so one bad row never stops the rest. */
export async function applyReview(c: pg.PoolClient, uid: string, plan: ReviewPlan, errors: string[]) {
  const done = { phone_assigned: 0, phone_deleted: 0, phone_restored: 0, people_moved: 0, companies_restored: 0 };
  const step = async (label: string, fn: () => Promise<void>) => {
    await c.query("SAVEPOINT rv");
    try { await fn(); await c.query("RELEASE SAVEPOINT rv"); } catch (e) { await c.query("ROLLBACK TO SAVEPOINT rv"); errors.push(`${label}: ${(e as Error).message}`); }
  };
  if (plan.company_restore.length) await step("put back companies", async () => { done.companies_restored = (await restoreContacts(c, uid, plan.company_restore)).restored; });
  if (plan.phone_restore.length) await step("put back phone contacts", async () => { done.phone_restored = (await restorePhoneContacts(c, plan.phone_restore)).restored; });
  if (plan.phone_delete.length) await step("delete phone contacts", async () => { done.phone_deleted = (await archivePhoneContacts(c, uid, plan.phone_delete, "Deleted in Excel")).deleted; });
  const byCompany = new Map<string, string[]>();
  for (const a of plan.phone_assign) { if (!byCompany.has(a.company_id)) byCompany.set(a.company_id, []); byCompany.get(a.company_id)!.push(a.phone_contact_id); }
  for (const [companyId, ids] of byCompany) await step(`assign phone contacts to ${companyId}`, async () => { await assignPhoneContacts(c, uid, ids, companyId); done.phone_assigned += ids.length; });
  for (const l of plan.phone_link ?? []) await step(`link phone contact ${l.phone_contact_id}`, async () => {
    await markPhoneContactAssigned(c, uid, l.phone_contact_id, l.person_id, l.company_id); done.phone_assigned += 1;
  });
  for (const m of plan.person_moves) await step(`move person ${m.person_id}`, async () => { await movePerson(c, uid, m.person_id, m.company_id); done.people_moved += 1; });
  return done;
}
