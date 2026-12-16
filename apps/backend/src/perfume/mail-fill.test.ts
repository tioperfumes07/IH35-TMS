/** Owner 2026-11-28 16:40 CT: the address / phone read from his own mail (invoice letterhead, signature) fills blanks only. */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { fillFromMail, listNoCompanyName, listNoCompanyNameRecommendations, mailFillSchema } from "./mail-fill.service.js";

describe("fill from mail — input", () => {
  it("needs an email, a known how and the evidence", () => {
    expect(mailFillSchema.safeParse({ records: [{ emails: ["a@b.com"], how: "Email invoice", evidence: "invoice 12 of 2026-10-01" }] }).success).toBe(true);
    expect(mailFillSchema.safeParse({ records: [{ emails: [], how: "Email invoice", evidence: "x" }] }).success).toBe(false);
    expect(mailFillSchema.safeParse({ records: [{ emails: ["a@b.com"], how: "Guess", evidence: "x" }] }).success).toBe(false);
    // ROUND 178.4: every value written is printed in the evidence.
    expect(mailFillSchema.safeParse({ records: [{ emails: ["a@b.com"], how: "Email signature", phone: "+1 305 555 0100", evidence: 'signature: "Tel +1 305 555 0100"' }] }).success).toBe(true);
    expect(mailFillSchema.safeParse({ records: [{ emails: ["a@b.com"], how: "Email signature", phone: "+1 305 555 0100", website: "b.com", evidence: 'signature: "Tel +1 305 555 0100"' }] }).success).toBe(false);
  });
});

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("fill from mail (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  const co = async (name: string, extra: Record<string, string | null> = {}) => {
    const cols = ["name", "source", "role", ...Object.keys(extra)];
    return (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id::text`,
      [name, "ZZMAILFILL", "vendor", ...Object.values(extra)])).rows[0]!.id;
  };
  const person = (companyId: string, email: string) => db.query(`INSERT INTO perfume.contact_people (company_id, email) VALUES ($1, $2)`, [companyId, email]);

  it("fills blanks on the one company that owns the email; the address block goes together; nothing is overwritten or created", async () => {
    const blank = await co("ZZMailFill Blank Inc.", { city: "Somewhere" });
    const full = await co("ZZMailFill Full Inc.", { address: "1 Old St, Edison, NJ 08817", phone: "+1 (732) 555-0100" });
    const a = await co("ZZMailFill Twin A"); const b = await co("ZZMailFill Twin B");
    await person(blank, "zz-ap@zzmailfill-blank.com"); await person(full, "zz-ap@zzmailfill-full.com");
    await person(a, "zz-1@zzmailfill-twin.com"); await person(b, "zz-2@zzmailfill-twin.com");
    const t = await fillFromMail(db as never, TEST_OWNER_USER_ID, [
      { emails: ["zz-ap@zzmailfill-blank.com"], address: "600 Corporate Ct, Suite F", city: "South Plainfield", state: "NJ", zip: "07080", country: "US",
        phone: "+1 (908) 490-1786", website: "www.zzmailfill-blank.com", how: "Email invoice", evidence: "invoice PDF, message 123" },
      { emails: ["zz-ap@zzmailfill-full.com"], address: "9 New Rd", city: "Miami", state: "FL", zip: "33101", phone: "+1 (305) 555-0199", website: "www.zzmailfill-full.com",
        how: "Email signature", evidence: "signature, 3 messages" },
      { emails: ["zz-1@zzmailfill-twin.com", "zz-2@zzmailfill-twin.com"], address: "5 Main St", how: "Email signature", evidence: "x" },
      { emails: ["zz-nobody@zzmailfill-none.com"], address: "5 Main St", how: "Email signature", evidence: "x" },
    ]);
    expect(t).toEqual({ records: 4, companies_filled: 2, address: 1, phone: 1, website: 2, unmatched: 1, ambiguous: 1, nothing_new: 0 });
    // The research city "Somewhere" is replaced together with the street — the block comes from one letterhead.
    expect((await db.query(`SELECT address, city, state, zip, phone, website FROM perfume.contact_companies WHERE id = $1`, [blank])).rows[0])
      .toEqual({ address: "600 Corporate Ct, Suite F", city: "South Plainfield", state: "NJ", zip: "07080", phone: "+1 (908) 490-1786", website: "www.zzmailfill-blank.com" });
    // A company with an address and phone keeps them; only the blank website is filled.
    expect((await db.query(`SELECT address, city, phone, website FROM perfume.contact_companies WHERE id = $1`, [full])).rows[0])
      .toEqual({ address: "1 Old St, Edison, NJ 08817", city: null, phone: "+1 (732) 555-0100", website: "www.zzmailfill-full.com" });
    const ev = (await db.query<{ detail: Record<string, unknown> }>(`SELECT detail FROM perfume.lead_events WHERE company_id = $1 AND action = 'details_filled'`, [blank])).rows;
    expect(ev).toHaveLength(1);
    expect(ev[0]!.detail).toMatchObject({ address: { from: null, to: "600 Corporate Ct, Suite F" }, city: { from: "Somewhere", to: "South Plainfield" }, how: "Email invoice" });
    expect((await db.query(`SELECT how FROM perfume.contact_origins WHERE company_id = $1`, [blank])).rows).toEqual([{ how: "Email invoice" }]);
    expect((await db.query(`SELECT 1 FROM perfume.contact_companies WHERE source = 'ZZMAILFILL'`)).rowCount).toBe(4);
    // A second pass changes nothing.
    const again = await fillFromMail(db as never, TEST_OWNER_USER_ID, [{ emails: ["zz-ap@zzmailfill-blank.com"], address: "1 Other St", phone: "+1 (111) 111-1111", how: "Email invoice", evidence: "y" }]);
    expect(again.nothing_new).toBe(1);
  });

  it("lists the companies named only by an email, with the person", async () => {
    const id = await co("zz-only@zzmailfill-gmail.com");
    await person(id, "zz-only@zzmailfill-gmail.com");
    const r = await listNoCompanyName(db as never);
    expect(r.rows.find((x: { id: string }) => x.id === id)).toMatchObject({ email: "zz-only@zzmailfill-gmail.com", role: "vendor" });
    expect(r.rows.every((x: { name: string }) => x.name.includes("@"))).toBe(true);
  });

  // Owner 2026-11-30 10:24 CT: the recommendation is computed set-wise (no per-email `%` scan) — it must pick the same company with the
  // same score pg_trgm's similarity() gives.
  it("recommends the closest company with exactly pg_trgm's similarity score", async () => {
    const target = await co("Zzqvx Fragrance House");
    await co("Zzqvx Fragrance Housewares Supply");
    const id = await co("zzqvx.fragrance.house@gmail.com");
    await person(id, "zzqvx.fragrance.house@gmail.com");
    const r = await listNoCompanyName(db as never);
    const row = r.rows.find((x: { id: string }) => x.id === id) as { rec_company_id: string; rec_score: number } | undefined;
    const want = (await db.query<{ s: number }>(`SELECT similarity(name_key, 'zzqvx fragrance house')::float8 AS s FROM perfume.contact_companies WHERE id = $1`, [target])).rows[0]!.s;
    expect(row).toMatchObject({ rec_company_id: target, rec_score: want });
  });

  // L.72.2 (2026-11-30 17:20 CT): pairs are now grouped on integer keys and pairs whose trigram counts differ more than 2× are dropped
  // before grouping (they can never reach 0.5). Every pick must still be pg_trgm's best: the brute-force similarity() over all companies.
  it("each recommendation equals the brute-force best similarity() at or above 0.5 (size pre-filter drops nothing that qualifies)", async () => {
    const long = await co("Zzwyk Parfums International Distribution Group");
    const short = await co("Zzwyk Parfums");
    const id = await co("zzwyk.parfums@gmail.com");
    await person(id, "zzwyk.parfums@gmail.com");
    const rec = (await listNoCompanyNameRecommendations(db as never)).rows.find((x) => x.id === id);
    const best = (await db.query<{ id: string; s: number }>(
      `SELECT id::text, similarity(name_key, 'zzwyk parfums')::float8 AS s FROM perfume.contact_companies
        WHERE archived_at IS NULL AND name NOT LIKE '%@%' AND id = ANY($1::uuid[]) ORDER BY s DESC LIMIT 1`, [[long, short]])).rows[0]!;
    expect(best.id).toBe(short);
    expect(rec).toMatchObject({ rec_company_id: best.id, rec_score: best.s });
  });
});
