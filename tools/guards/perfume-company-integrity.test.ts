/**
 * PERFUME COMPANY INTEGRITY GUARD — L.95.1 (2026-12-10, CC-1)
 *
 * Integration tests that seed each K-defect type and assert the engine detects it.
 * On prod: K1=0 K2=0 K4=0 K5=0 K7=0 (the DONE bar for L.95.1).
 *
 * Runs only in CI (GITHUB_ACTIONS=true) with DATABASE_URL set to a test database.
 * Every test runs inside a rolled-back transaction so prod data is never touched.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../../apps/backend/src/lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../apps/backend/test-helpers/db-fixture.js";
import { TEST_OWNER_USER_ID } from "../../apps/backend/test-helpers/constants.js";
import { runIntegrityChecks, summarize } from "../../apps/backend/src/perfume/company-integrity.service.js";

/** Make a unique test prefix to avoid collisions with any live data. */
const P = `ZZ_L95_${Date.now()}`;

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("perfume company integrity K-checks (real Postgres, rolled back)", () => {
  let db: pg.Client;

  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });

  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  async function mkCo(name: string, overrides: Record<string, unknown> = {}) {
    const cols = ["name", "source", "role", ...Object.keys(overrides)];
    const vals = [name, "test", "none", ...Object.values(overrides)];
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (${cols.join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")}) RETURNING id::text`,
      vals
    );
    return rows[0]!.id;
  }

  async function mkPerson(companyId: string) {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_people (company_id, name, created_by) VALUES ($1::uuid, $2, $3::uuid) RETURNING id::text`,
      [companyId, `${P}_person`, TEST_OWNER_USER_ID]
    );
    return rows[0]!.id;
  }

  async function integrityFor(nameFilter: string) {
    const result = await runIntegrityChecks(db as never);
    return result.rows.filter((r) => r.company_name.startsWith(nameFilter));
  }

  // K1 — duplicate name_key
  it("K1: two companies with the same name_key → both flagged", async () => {
    await mkCo(`${P}_K1_Alpha`);
    await mkCo(`${P}_K1_Alpha LLC`); // same name_key as above
    const rows = await integrityFor(`${P}_K1_Alpha`);
    expect(rows.every((r) => r.k1_dup_name_key)).toBe(true);
    const result = await runIntegrityChecks(db as never);
    expect(summarize(result).k1_dup_name_key).toBeGreaterThanOrEqual(rows.length);
  });

  // K4 — merged company points to an archived target
  it("K4: merged company whose merged_into_id is archived → flagged", async () => {
    const target = await mkCo(`${P}_K4_Target`);
    const dupe = await mkCo(`${P}_K4_Dupe`);
    await db.query(`UPDATE perfume.contact_companies SET archived_at = now(), merged_into_id = $2::uuid, updated_at = now() WHERE id = $1::uuid`, [target, target]);
    await db.query(`UPDATE perfume.contact_companies SET merged_into_id = $2::uuid, updated_at = now() WHERE id = $1::uuid`, [dupe, target]);
    const rows = await integrityFor(`${P}_K4`);
    const dupeRow = rows.find((r) => r.company_name.includes("K4_Dupe"));
    expect(dupeRow?.k4_bad_merged_into).toBe(true);
  });

  // K5 standalone — live person on an archived company (not in live-company loop)
  it("K5: live person on archived company → appears in k5_people standalone list", async () => {
    const co = await mkCo(`${P}_K5_Archived`);
    await mkPerson(co);
    await db.query(`UPDATE perfume.contact_companies SET archived_at = now(), updated_at = now() WHERE id = $1::uuid`, [co]);
    const result = await runIntegrityChecks(db as never);
    // K5 people list must include our planted person's company
    const hit = result.k5_people.find((p) => p.company_id === co);
    expect(hit).toBeDefined();
    expect(result.k5_people.length).toBeGreaterThanOrEqual(1);
    expect(summarize(result).k5_people_on_dead).toBeGreaterThanOrEqual(1);
    // And it must be in planned (k5_to_archive equivalent list)
    expect(result.k5_people.map((p) => p.company_id)).toContain(co);
  });

  // K2 — duplicate non-free-mail domain
  it("K2: two live companies share a non-free-mail domain → both flagged", async () => {
    const dom = `${P.toLowerCase().replace(/_/g, "")}test.example.com`;
    await mkCo(`${P}_K2_A`, { domain: dom });
    await mkCo(`${P}_K2_B`, { domain: dom });
    const rows = await integrityFor(`${P}_K2_`);
    expect(rows.every((r) => r.k2_dup_domain)).toBe(true);
    const result = await runIntegrityChecks(db as never);
    expect(summarize(result).k2_dup_domain).toBeGreaterThanOrEqual(2);
  });

  // K7b — vendor-role company with no linked buy/sell vendor → WARN (not FAIL)
  it("K7b: vendor company with no buy/sell vendor linked → WARN verdict", async () => {
    await mkCo(`${P}_K7_VendorNoVendor`, { role: "vendor" });
    const rows = await integrityFor(`${P}_K7_VendorNoVendor`);
    expect(rows.length).toBe(1);
    expect(rows[0]!.k7_company_no_vendor).toBe(true);
    expect(rows[0]!.verdict).toBe("WARN"); // downgraded from FAIL
  });

  // K7a standalone — sell vendor with no company_id → appears in k7_vendors list
  it("K7a: sell vendor with no company_id → appears in k7_vendors standalone list", async () => {
    const { rows: [v] } = await db.query<{ id: string }>(
      `INSERT INTO perfume.vendors (short_name, kind, created_by) VALUES ($1, 'sell', $2::uuid) RETURNING id::text`,
      [`${P}_K7VendorNoCompany`, TEST_OWNER_USER_ID]
    );
    const result = await runIntegrityChecks(db as never);
    const hit = result.k7_vendors.find((x) => x.vendor_id === v!.id);
    expect(hit).toBeDefined();
    expect(result.k7_vendors.length).toBeGreaterThanOrEqual(1);
    expect(summarize(result).k7_vendor_no_company).toBeGreaterThanOrEqual(1);
    expect(result.k7_vendors.map((x) => x.vendor_id)).toContain(v!.id);
  });
});
