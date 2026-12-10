/**
 * COMPANY LINE TEST — L.95.1 (2026-12-10, CC-1 by LEAD order)
 * Owner: "i need the same for the customers and vendors and emails and telephone contacts, the engines created to perfect, fixed etc."
 *
 * Read-only. Tests every live company (3,021 expected) against K1–K7 integrity checks:
 *   K1 name_key unique           — no two live companies share a name_key
 *   K2 domain unique             — no two live companies share a non-free-mail domain
 *   K3 role agrees               — role matches business records (vendors / quotes / orders)
 *   K4 merged → live target      — a merged company's merged_into_id points to a live (non-archived) company
 *   K5 no people on dead company — no live person on an archived or merged company
 *   K6 near-duplicate names      — same name after stripping legal suffixes
 *   K7 vendor ↔ company link     — every buy/sell vendor has a company_id; every vendor-role company links back
 *
 * DONE bar: K1=0 K2=0 K4=0 K5=0 K7=0
 *
 * Usage:
 *   DATABASE_URL=<prod-readonly-url> npx tsx tools/perfume-audit/company-line-test.ts [out.csv]
 *   DATABASE_URL=<url> npx tsx tools/perfume-audit/company-line-test.ts --repair [out.csv]
 *
 * Never writes to the database in read-only mode (default). Pass --repair to run K5+K7 data repairs.
 */
import pg from "pg";
import { mkdirSync } from "node:fs";
import { createWriteStream } from "node:fs";
import { dirname } from "node:path";
import { runIntegrityChecks, summarize, repairK5, repairK7LinkVendor } from "../../apps/backend/src/perfume/company-integrity.service.js";

const REPAIR_FLAG = process.argv.includes("--repair");
const csvArg = process.argv.find((a) => a.endsWith(".csv"));
const outFile = csvArg ?? "docs/perfume/audit/12-10-2026-CC1-COMPANY-LINE-TEST.csv";

function esc(s: unknown): string {
  if (s == null) return "";
  return `"${String(s).replace(/"/g, '""')}"`;
}

async function main() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error("DATABASE_URL is required (export DATABASE_URL=<prod-readonly-url>)");

  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();

  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL app.bypass_rls='lucia'");

    if (REPAIR_FLAG) {
      console.error("[REPAIR] Running K5 + K7 repairs...");
      // Find the owner user id to attribute the repair events
      const { rows: ownerRows } = await client.query<{ id: string }>(
        `SELECT u.id::text FROM identity.users u JOIN org.user_roles r ON r.user_id = u.id WHERE r.role = 'owner' LIMIT 1`
      );
      const uid = ownerRows[0]?.id;
      if (!uid) throw new Error("No owner user found for repair attribution");

      const k5 = await repairK5(client as unknown as Parameters<typeof repairK5>[0], uid);
      console.error(`[REPAIR] K5 archived ${k5.archived_people} people on dead companies`);

      // K7: find unlinked buy/sell vendors and repair each
      const { rows: unlinked } = await client.query<{ id: string; name: string }>(
        `SELECT v.id::text, v.short_name AS name FROM perfume.vendors v
         WHERE v.archived_at IS NULL AND v.kind IN ('buy','sell') AND v.company_id IS NULL`
      );
      for (const v of unlinked) {
        const result = await repairK7LinkVendor(
          client as unknown as Parameters<typeof repairK7LinkVendor>[0],
          uid, v.id, v.name
        );
        console.error(`[REPAIR] K7 linked vendor "${v.name}" → company ${result.company_id}`);
        await new Promise((r) => setTimeout(r, 1100)); // ≤1 write/sec per round policy
      }

      await client.query("COMMIT");
      console.error("[REPAIR] Done. Re-running integrity checks for final numbers...");
      await client.query("BEGIN");
      await client.query("SET LOCAL app.bypass_rls='lucia'");
    }

    console.error("Loading all live companies...");
    const rows = await runIntegrityChecks(client as unknown as Parameters<typeof runIntegrityChecks>[0]);
    const sum = summarize(rows);

    console.error(`Total companies: ${sum.total} | PASS: ${sum.pass} | WARN: ${sum.warn} | FAIL: ${sum.fail}`);
    console.error(`K1=${sum.k1_dup_name_key} K2=${sum.k2_dup_domain} K3=${sum.k3_role_mismatch} K4=${sum.k4_bad_merged_into} K5=${sum.k5_people_on_dead} K6=${sum.k6_near_dup} K7v=${sum.k7_vendor_no_company} K7c=${sum.k7_company_no_vendor}`);

    // Print summary to stdout (single-line parseable for CI/OUTBOX)
    console.log(`K1=${sum.k1_dup_name_key} K2=${sum.k2_dup_domain} K4=${sum.k4_bad_merged_into} K5=${sum.k5_people_on_dead} K7=${sum.k7_vendor_no_company + sum.k7_company_no_vendor} | total=${sum.total} pass=${sum.pass} warn=${sum.warn} fail=${sum.fail}`);

    // Write CSV
    mkdirSync(dirname(outFile), { recursive: true });
    const ws = createWriteStream(outFile, "utf8");
    ws.write("company_id,company_name,role,verdict,K1_dup_name_key,K2_dup_domain,K3_role_mismatch,K4_bad_merged_into,K5_people_on_dead,K6_near_dup,K7_vendor_no_company,K7_company_no_vendor\n");
    for (const r of rows) {
      ws.write([
        esc(r.company_id), esc(r.company_name), esc(r.role), esc(r.verdict),
        r.k1_dup_name_key ? "FAIL" : "", r.k2_dup_domain ? "FAIL" : "",
        esc(r.k3_role_mismatch), r.k4_bad_merged_into ? "FAIL" : "",
        r.k5_people_on_dead ? "FAIL" : "", esc(r.k6_near_dup),
        r.k7_vendor_no_company ? "FAIL" : "", r.k7_company_no_vendor ? "FAIL" : "",
      ].join(",") + "\n");
    }
    await new Promise<void>((res, rej) => { ws.end((err) => (err ? rej(err) : res())); });
    console.error(`CSV written to ${outFile}`);
  } finally {
    await client.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
