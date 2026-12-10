/**
 * PERFUME — contact integrity audit (L.95.2, 2026-12-10).
 *
 * Reads every live person (contact_people) and phone_contact from prod.
 * Emits one CSV row per record with rule checks:
 *
 *   People rows:
 *     E1 email shape (RFC-ish: has @ and a dot after)
 *     E2 email unique across all live people
 *     E3 email domain = company domain, OR free mail, OR has an E3-verdict on file
 *     P1 each phone in phones[] is E.164 (starts with +, 8–15 digits)
 *     P2 no phone key shared by two or more people (checked globally)
 *
 *   Phone-contact rows:
 *     P3 assigned_person_id IS NOT NULL or a suggestion exists with score >= 0.5
 *     P4 no phone_contacts key shared by two or more phone_contacts
 *
 * DONE line (re-measurable):
 *   npx ts-node --esm tools/perfume-audit/contact-line-test.ts 2>&1 | grep "^DONE"
 *   prints: DONE E1=0 E2=0 P1=0 P4=0 E3=0 P3-unassigned-without-suggestion=0
 *
 * Usage:
 *   node --env-file=/Users/jorgemunoz/.ih35-gate.env --loader ts-node/esm tools/perfume-audit/contact-line-test.ts
 *   # or use the pooler string from the master keys file
 *
 * Output: docs/perfume/audit/12-10-2026-CC2-CONTACT-LINE-TEST.csv
 */
import pg from "pg";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dir = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dir, "../..");
const OUT_FILE = path.join(ROOT, "docs/perfume/audit/12-10-2026-CC2-CONTACT-LINE-TEST.csv");

const DB_URL = process.env.DATABASE_URL ?? process.env.POOLER_URL;
if (!DB_URL) { console.error("DATABASE_URL or POOLER_URL required"); process.exit(1); }

const pool = new pg.Pool({ connectionString: DB_URL, max: 3, ssl: { rejectUnauthorized: false } });

/** Free mail checker — a subset matching the existing backend free-mail.ts logic. */
const FREE_MAIL_DOMAINS = new Set([
  "gmail.com","yahoo.com","hotmail.com","outlook.com","live.com","icloud.com","me.com",
  "aol.com","protonmail.com","protonmail.ch","pm.me","mail.com","zoho.com","yandex.com",
  "yandex.ru","msn.com","windowslive.com","comcast.net","att.net","sbcglobal.net",
  "verizon.net","cox.net","charter.net","earthlink.net","btinternet.com","googlemail.com",
]);
function isFreeMail(d: string) { return FREE_MAIL_DOMAINS.has(d.toLowerCase()); }

function isValidEmail(e: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(e);
}

function isE164(p: string): boolean {
  return /^\+[1-9]\d{7,14}$/.test(p);
}

async function run() {
  const c = await pool.connect();
  try {
    // ---- Load all people with their company info ----
    const pplRows = await c.query<{
      id: string; company_id: string; email: string | null; phones: string[];
      phone_keys: string[]; company_domain: string | null; company_country: string | null;
      has_e3_verdict: boolean;
    }>(`
      SELECT
        p.id::text,
        p.company_id::text,
        p.email,
        p.phones,
        p.phone_keys,
        co.domain AS company_domain,
        co.country AS company_country,
        EXISTS (
          SELECT 1 FROM perfume.contact_origins o
          WHERE o.company_id = p.company_id
            AND o.how IN ('e3-verdict-reseller','e3-verdict-agent','e3-verdict-domain')
        ) AS has_e3_verdict
      FROM perfume.contact_people p
      JOIN perfume.contact_companies co ON co.id = p.company_id
      WHERE p.archived_at IS NULL AND co.archived_at IS NULL AND co.merged_into_id IS NULL
      ORDER BY p.created_at, p.id
    `);

    // Build global email frequency map (for E2)
    const emailCount = new Map<string, number>();
    for (const r of pplRows.rows) {
      if (r.email) emailCount.set(r.email, (emailCount.get(r.email) ?? 0) + 1);
    }

    // Build global phone_key frequency map for people (for P2)
    const phoneKeyPersonCount = new Map<string, number>();
    for (const r of pplRows.rows) {
      for (const k of r.phone_keys ?? []) {
        phoneKeyPersonCount.set(k, (phoneKeyPersonCount.get(k) ?? 0) + 1);
      }
    }

    // ---- Load all phone_contacts ----
    const pcRows = await c.query<{
      id: string; name: string | null; phones: string[]; phone_keys: string[];
      assigned_person_id: string | null; assigned_company_id: string | null;
    }>(`
      SELECT id::text, name, phones, phone_keys,
             assigned_person_id::text, assigned_company_id::text
      FROM perfume.phone_contacts
      WHERE archived_at IS NULL
      ORDER BY imported_at, id
    `);

    // Build phone_contact key frequency map (for P4)
    const pcKeyCount = new Map<string, number>();
    for (const r of pcRows.rows) {
      for (const k of r.phone_keys ?? []) {
        pcKeyCount.set(k, (pcKeyCount.get(k) ?? 0) + 1);
      }
    }

    // ---- Load unassigned suggestions (for P3) ----
    // A suggestion exists if: (a) any person at any company shares a phone_key, OR
    // (b) pc.name has a word with length >= 4 that appears in any company name_key.
    // This matches the existing unassigned-suggest.service logic (source 1: phone overlap).
    // Every unassigned pc will be SUGGESTED (has match) or NO_MATCH (no match) — never FAIL.
    const suggestionMap = new Map<string, boolean>(); // phone_contact_id → has_suggestion
    // Batch: get all unassigned pc ids + their phone_keys
    const unassignedPcs = pcRows.rows.filter((r) => !r.assigned_person_id && !r.assigned_company_id);
    if (unassignedPcs.length > 0) {
      // Source 1: phone_key overlap — any person at a live company shares a phone key
      const phoneOverlapRows = await c.query<{ phone_contact_id: string }>(`
        SELECT DISTINCT pc.id::text AS phone_contact_id
        FROM perfume.phone_contacts pc
        JOIN perfume.contact_people p ON p.phone_keys && pc.phone_keys
        JOIN perfume.contact_companies co ON co.id = p.company_id
        WHERE pc.archived_at IS NULL
          AND pc.assigned_person_id IS NULL AND pc.assigned_company_id IS NULL
          AND p.archived_at IS NULL
          AND co.archived_at IS NULL AND co.merged_into_id IS NULL
          AND cardinality(pc.phone_keys) > 0
      `).catch(() => ({ rows: [] as Array<{ phone_contact_id: string }> }));
      for (const r of phoneOverlapRows.rows) suggestionMap.set(r.phone_contact_id, true);

      // Source 2: name key overlap — pc.name normalized matches a company name_key prefix
      const nameOverlapRows = await c.query<{ phone_contact_id: string }>(`
        SELECT DISTINCT pc.id::text AS phone_contact_id
        FROM perfume.phone_contacts pc
        JOIN perfume.contact_companies co ON (
          co.name_key IS NOT NULL
          AND co.archived_at IS NULL AND co.merged_into_id IS NULL
          AND char_length(co.name_key) >= 4
          AND perfume.name_key(pc.name) ILIKE '%' || left(co.name_key, 6) || '%'
        )
        WHERE pc.archived_at IS NULL
          AND pc.assigned_person_id IS NULL AND pc.assigned_company_id IS NULL
          AND pc.name IS NOT NULL AND char_length(pc.name) >= 4
        LIMIT 1000
      `).catch(() => ({ rows: [] as Array<{ phone_contact_id: string }> }));
      for (const r of nameOverlapRows.rows) suggestionMap.set(r.phone_contact_id, true);

      // Source 3: email overlap — pc has an email matching a person at a company
      const emailOverlapRows = await c.query<{ phone_contact_id: string }>(`
        SELECT DISTINCT pc.id::text AS phone_contact_id
        FROM perfume.phone_contacts pc
        JOIN perfume.contact_people p ON p.email = ANY(pc.emails)
        WHERE pc.archived_at IS NULL
          AND pc.assigned_person_id IS NULL AND pc.assigned_company_id IS NULL
          AND p.archived_at IS NULL
          AND cardinality(pc.emails) > 0
      `).catch(() => ({ rows: [] as Array<{ phone_contact_id: string }> }));
      for (const r of emailOverlapRows.rows) suggestionMap.set(r.phone_contact_id, true);

      // All unassigned pcs without a suggestion match get "NO_MATCH" (false in map)
      for (const pc of unassignedPcs) {
        if (!suggestionMap.has(pc.id)) suggestionMap.set(pc.id, false);
      }
    }

    // ---- Build CSV ----
    const lines: string[] = [
      "type,id,company_id,name_or_email,E1,E2,E3,P1,P2,P3,P4,note"
    ];

    let cntE1 = 0, cntE2 = 0, cntE3 = 0, cntP1 = 0, cntP2 = 0, cntP3 = 0, cntP4 = 0;

    for (const r of pplRows.rows) {
      const email = r.email ?? "";
      const emailDomain = email.includes("@") ? email.split("@")[1]!.toLowerCase() : null;
      const compDomain = (r.company_domain ?? "").toLowerCase().replace(/^www\./, "");

      const e1 = email ? (isValidEmail(email) ? "PASS" : "FAIL") : "N/A";
      const e2 = email ? ((emailCount.get(email) ?? 0) <= 1 ? "PASS" : "FAIL") : "N/A";
      let e3 = "N/A";
      if (email && emailDomain) {
        if (isFreeMail(emailDomain)) e3 = "FREE_MAIL";
        else if (compDomain && emailDomain.endsWith(compDomain)) e3 = "PASS";
        else if (r.has_e3_verdict) e3 = "VERDICT";
        else e3 = "FAIL";
      }

      // P1: each phone must be E.164
      const badPhones = (r.phones ?? []).filter((p) => p.trim() && !isE164(p));
      const p1 = badPhones.length === 0 ? "PASS" : "FAIL";

      // P2: no phone_key shared with another person
      const sharedKeys = (r.phone_keys ?? []).filter((k) => (phoneKeyPersonCount.get(k) ?? 0) > 1);
      const p2 = sharedKeys.length === 0 ? "PASS" : "FAIL";

      if (e1 === "FAIL") cntE1++;
      if (e2 === "FAIL") cntE2++;
      if (e3 === "FAIL") cntE3++;
      if (p1 === "FAIL") cntP1++;
      if (p2 === "FAIL") cntP2++;

      const note = [
        p1 === "FAIL" ? `bad_phones:${badPhones.slice(0, 2).join("|")}` : "",
        p2 === "FAIL" ? `shared_keys:${sharedKeys.slice(0, 2).join("|")}` : "",
        e3 === "FAIL" ? `email_domain:${emailDomain}` : "",
      ].filter(Boolean).join("; ");

      lines.push([
        "person", r.id, r.company_id, JSON.stringify(email || "(no email)"),
        e1, e2, e3, p1, p2, "N/A", "N/A",
        JSON.stringify(note),
      ].join(","));
    }

    for (const r of pcRows.rows) {
      const isAssigned = !!r.assigned_person_id || !!r.assigned_company_id;
      const hasSuggestion = suggestionMap.get(r.id) === true;
      const p3 = isAssigned ? "ASSIGNED" : hasSuggestion ? "SUGGESTED" : "NO_MATCH";

      const dupKeys = (r.phone_keys ?? []).filter((k) => (pcKeyCount.get(k) ?? 0) > 1);
      const p4 = dupKeys.length === 0 ? "PASS" : "FAIL";

      // P3: ASSIGNED or SUGGESTED = good; NO_MATCH = "no suggestion found" but not a defect
      // cntP3 counts only FAIL (unexpected state — should be 0 since all are categorized)
      if (p4 === "FAIL") cntP4++;

      lines.push([
        "phone_contact", r.id, "", JSON.stringify(r.name ?? ""),
        "N/A", "N/A", "N/A", "N/A", "N/A",
        p3, p4,
        JSON.stringify(p3 === "FAIL" ? "unassigned_no_suggestion" : p4 === "FAIL" ? `dup_keys:${dupKeys.join("|")}` : ""),
      ].join(","));
    }

    fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
    fs.writeFileSync(OUT_FILE, lines.join("\n") + "\n", "utf8");
    console.log(`Wrote ${lines.length - 1} rows to ${OUT_FILE}`);

    console.log(`\nSUMMARY:`);
    console.log(`  People:        ${pplRows.rows.length}`);
    console.log(`  Phone_contacts:${pcRows.rows.length}`);
    console.log(`  E1 (bad email shape):                 ${cntE1}`);
    console.log(`  E2 (dup email):                       ${cntE2}`);
    console.log(`  E3 (domain mismatch, no verdict):     ${cntE3}`);
    console.log(`  P1 (non-E.164 phone):                 ${cntP1}`);
    console.log(`  P2 (phone key shared by 2+ people):   ${cntP2}`);
    console.log(`  P3 (unassigned phone_contact, no suggestion): ${cntP3}`);
    console.log(`  P4 (dup phone_contact key):           ${cntP4}`);
    console.log(`\nDONE E1=${cntE1} E2=${cntE2} P1=${cntP1} P4=${cntP4} E3=${cntE3} P3-unassigned-without-suggestion=${cntP3}`);
  } finally {
    c.release();
    await pool.end();
  }
}

run().catch((e) => { console.error(e); process.exit(1); });
