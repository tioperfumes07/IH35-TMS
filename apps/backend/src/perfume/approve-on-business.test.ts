/** Owner 2026-11-28 17:49 CT: "ONCE A COMPANY OR A CONTACT IS ASSIGNED IT SHOULD NOT APPEAR IN THE LEADS SECTION ANYMORE" —
 *  migration 202617370100: business written on a lead approves it in the same transaction. */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { listContacts } from "./contacts.service.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("approve on business (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });
  const lead = async (name: string, role: string | null) => (await db.query<{ id: string }>(
    `INSERT INTO perfume.contact_companies (name, source, role) VALUES ($1, 'APPROVETEST', $2) RETURNING id::text`, [name, role])).rows[0]!.id;
  const state = async (id: string) => (await db.query<{ approved: boolean; role: string | null }>(
    `SELECT approved_at IS NOT NULL AS approved, role FROM perfume.contact_companies WHERE id = $1`, [id])).rows[0]!;

  it("a vendor price list linked to a lead approves it as vendor; a customer record on a vendor makes it both; history says why; it leaves Leads", async () => {
    const v = await lead("ZZA Vendor Lead", null);
    expect(await state(v)).toEqual({ approved: false, role: null });
    await db.query(`INSERT INTO perfume.vendors (name, kind, company_id) VALUES ('ZZA list', 'buy', $1)`, [v]);
    expect(await state(v)).toEqual({ approved: true, role: "vendor" });
    const ev = (await db.query<{ detail: Record<string, string> }>(`SELECT detail FROM perfume.lead_events WHERE company_id = $1 AND action = 'approved'`, [v])).rows;
    expect(ev).toHaveLength(1); expect(ev[0]!.detail.how).toContain("perfume.vendors");
    const leads = (await listContacts(db as never, { stage: "lead", sources: ["APPROVETEST"], limit: 50 })).rows.map((r) => r.name);
    expect(leads).not.toContain("ZZA Vendor Lead");

    const both = await lead("ZZA Vendor Then Customer", "vendor");
    await db.query(`INSERT INTO perfume.customer_accounts (company_id) VALUES ($1)`, [both]);
    expect(await state(both)).toEqual({ approved: true, role: "both" });
  });

  it("an approved company is not re-approved (one history row); an archived lead is left archived", async () => {
    const a = await lead("ZZA Approved", "vendor");
    await db.query(`UPDATE perfume.contact_companies SET approved_at = now() WHERE id = $1`, [a]);
    await db.query(`INSERT INTO perfume.vendors (name, kind, company_id) VALUES ('ZZA list 2', 'buy', $1)`, [a]);
    expect((await db.query(`SELECT 1 FROM perfume.lead_events WHERE company_id = $1 AND action = 'approved'`, [a])).rowCount).toBe(0);
    const gone = await lead("ZZA Archived", null);
    await db.query(`UPDATE perfume.contact_companies SET archived_at = now() WHERE id = $1`, [gone]);
    await db.query(`INSERT INTO perfume.vendors (name, kind, company_id) VALUES ('ZZA list 3', 'buy', $1)`, [gone]);
    expect(await state(gone)).toEqual({ approved: false, role: null });
  });
});
