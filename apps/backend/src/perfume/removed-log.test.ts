/** Owner 2026-11-28 19:01 CT: the Removed Excel lists every company, person and phone card that left the contacts database. */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { removedLog } from "./removed-log.service.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("removed log (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  it("lists removed and merged companies, removed people and removed phone cards — live ones never", async () => {
    const ins = async (name: string) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, role) VALUES ($1, 'ZZREMOVED', 'vendor') RETURNING id::text`, [name])).rows[0]!.id;
    const keep = await ins("ZZRemoved Keeper"); const gone = await ins("ZZRemoved Gone"); const dup = await ins("ZZRemoved Dup");
    await db.query(`UPDATE perfume.contact_companies SET archived_at = now() WHERE id = $1`, [gone]);
    await db.query(`UPDATE perfume.contact_companies SET archived_at = now(), merged_into_id = $2 WHERE id = $1`, [dup, keep]);
    await db.query(`INSERT INTO perfume.contact_people (company_id, email, archived_at) VALUES ($1, 'zz-gone@zzremoved.com', now()), ($1, 'zz-live@zzremoved.com', NULL)`, [keep]);
    await db.query(`INSERT INTO perfume.phone_contacts (name, phones, import_key, archived_at, archive_reason) VALUES
      ('ZZRemoved Card', ARRAY['+1 (956) 555-0101'], 'zzremoved|1|', now(), 'personal'), ('ZZLive Card', ARRAY['+1 (956) 555-0102'], 'zzlive|1|', NULL, NULL)`);
    const r = await removedLog(db as never);
    const co = r.companies.filter((x) => String(x.name).startsWith("ZZRemoved"));
    expect(co.map((x) => [x.name, x.merged, x.merged_into]).sort()).toEqual([["ZZRemoved Dup", true, "ZZRemoved Keeper"], ["ZZRemoved Gone", false, null]]);
    expect(r.people.filter((x) => String(x.email).endsWith("@zzremoved.com")).map((x) => [x.email, x.company])).toEqual([["zz-gone@zzremoved.com", "ZZRemoved Keeper"]]);
    expect(r.phone_cards.filter((x) => String(x.name).startsWith("ZZ")).map((x) => [x.name, x.archive_reason])).toEqual([["ZZRemoved Card", "personal"]]);
  });
});
