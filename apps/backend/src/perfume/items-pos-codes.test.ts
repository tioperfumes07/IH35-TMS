/**
 * MY POS item codes (owner 2026-11-28 19:48 CT): each code is read through the list matcher; one item fits → TIO code + POS code +
 * ticket written with history; two codes on one item / code already elsewhere → held, nothing written; preview writes nothing.
 * Real Postgres, one transaction rolled back.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { posCodesRun, readPosLine } from "./items-pos-codes.service.js";
import { identify, looseKey } from "./normalize.js";

describe("readPosLine", () => {
  it("reads the POS's own prefixes", () => {
    expect(readPosLine("PE-360 RED HOMBRE 100ML EDT")).toEqual({ brand: "PERRY ELLIS", text: "360 RED HOMBRE 100ML EDT", section: null });
    expect(readPosLine("SM-SET ARMAF CLUB MILLESTONE 4PZ")).toMatchObject({ brand: null, section: "SETS MEN" });
    expect(readPosLine("ARMAF-CLUB LA NUIT INTENSE MAN 100")).toMatchObject({ brand: null, text: "ARMAF CLUB LA NUIT INTENSE MAN 100" });
    expect(readPosLine("TESTER VERS BRIGHT CRYSTAL90Ml EDT").brand).toBeNull();
  });
});

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("POS item codes (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  const item = async (brand: string, name: string, ml: number, conc: string, gender: string) => {
    const id = identify({ description: `${name} ${ml}ML ${conc} ${gender === "M" ? "MEN" : "WOMEN"}`, brand });
    return (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, flags, identity_key, loose_key, display_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id::text`,
      [id.brand, id.nameText, id.sizeMl, id.conc, id.gender, id.flags, id.key, looseKey(id), `${id.brand} · ${id.nameText}`])).rows[0]!.id;
  };

  it("writes one-item fits with history, holds twins and taken codes, preview writes nothing", async () => {
    const a = await item("PERRY ELLIS", "ZZQPOS RED", 100, "EDT", "M");
    const b = await item("PERRY ELLIS", "ZZQPOS BLUE", 100, "EDT", "M");
    await db.query(`UPDATE perfume.items SET internal_code = 'ZZQTAKEN' WHERE id <> $1::uuid AND id <> $2::uuid AND merged_into_id IS NULL AND id = (SELECT id FROM perfume.items WHERE merged_into_id IS NULL AND id NOT IN ($1::uuid,$2::uuid) LIMIT 1)`, [a, b]);
    const rows = [
      { code: "zzq360r", description: "PE-ZZQPOS RED HOMBRE 100ML EDT" },
      { code: "ZZQB1", description: "PE-ZZQPOS BLUE HOMBRE 100ML EDT" },
      { code: "ZZQB2", description: "PE-ZZQPOS BLUE MAN 100 Ml EDT SPY" },
      { code: "ZZQTAKEN", description: "PE-ZZQPOS RED HOMBRE 100ML EDT" },
    ];
    const pre = await posCodesRun(db as never, TEST_OWNER_USER_ID, rows, false);
    expect(pre.written).toBe(0);
    expect((await db.query(`SELECT internal_code FROM perfume.items WHERE id = $1::uuid`, [a])).rows[0].internal_code).toBeNull();
    // ZZQ360R and ZZQTAKEN both fit RED → held (twins); ZZQB1 + ZZQB2 both fit BLUE → held.
    expect(pre.fit).toBe(0);
    expect(pre.held.map((h) => h.code).sort()).toEqual(["ZZQ360R", "ZZQB1", "ZZQB2", "ZZQTAKEN"]);

    const r = await posCodesRun(db as never, TEST_OWNER_USER_ID, [rows[0]!], true);
    expect(r.written).toBe(1);
    const it = (await db.query(`SELECT internal_code, pos_code, ticket_description FROM perfume.items WHERE id = $1::uuid`, [a])).rows[0];
    expect(it).toEqual({ internal_code: "ZZQ360R", pos_code: "ZZQ360R", ticket_description: "PE-ZZQPOS RED HOMBRE 100ML EDT" });
    expect((await db.query(`SELECT count(*)::int n FROM perfume.item_events WHERE item_id = $1::uuid AND kind IN ('tio_code','edited')`, [a])).rows[0].n).toBe(2);
    // Run again: nothing new, the item keeps its code.
    expect(await posCodesRun(db as never, TEST_OWNER_USER_ID, [rows[0]!], true)).toMatchObject({ written: 0, already: 1 });
    expect((await db.query(`SELECT count(*)::int n FROM perfume.item_events WHERE item_id = $1::uuid AND kind IN ('tio_code','edited')`, [a])).rows[0].n).toBe(2);
  });

  it("owner's own code shape: a dot in the code and a 45-character ticket are written (ADETSALE has 471 such codes)", async () => {
    const x = await item("RALPH LAUREN", "ZZQDOT ROMANCE", 100, "EDP", "W");
    const desc = "RL-ZZQDOT ROMANCE MUJER 100 Ml-EDP SPY NEW PACK SPRAY"; // 50 characters
    const r = await posCodesRun(db as never, TEST_OWNER_USER_ID, [{ code: "MZZQ3.30101", description: desc }], true);
    expect(r.written).toBe(1);
    expect((await db.query(`SELECT internal_code, pos_code, ticket_description FROM perfume.items WHERE id = $1::uuid`, [x])).rows[0])
      .toEqual({ internal_code: "MZZQ3.30101", pos_code: "MZZQ3.30101", ticket_description: desc });
  });
});
