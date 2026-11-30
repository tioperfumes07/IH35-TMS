/** Owner 18:21 CT: the company Edit pop-up — fields saved with one history row; list values must be in their own catalog. */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { companyDetailsSchema, updateCompanyDetails } from "./company-details.service.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("company details (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  it("saves fields + lists with one history row; a value not in its list is refused", async () => {
    for (const [k, v] of [["industry", "Zqd Perfume"], ["review_tag", "Zqd Check"]]) {
      await db.query(`INSERT INTO perfume.catalog_values (kind, value) VALUES ($1, $2)`, [k, v]);
    }
    const id = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source, city) VALUES ('Zqd Co', 'test', 'Laredo') RETURNING id::text`)).rows[0]!.id;
    const u = (x: unknown) => updateCompanyDetails(db as unknown as pg.PoolClient, TEST_OWNER_USER_ID, id, companyDetailsSchema.parse(x));
    expect(await u({ city: "Nuevo Laredo", categories: ["Zqd Perfume"], review_tags: ["Zqd Check"] })).toEqual({ changed: 3 });
    expect((await db.query(`SELECT city, categories, review_tags FROM perfume.contact_companies WHERE id = $1::uuid`, [id])).rows[0])
      .toEqual({ city: "Nuevo Laredo", categories: ["Zqd Perfume"], review_tags: ["Zqd Check"] });
    const ev = (await db.query(`SELECT detail FROM perfume.lead_events WHERE entity_id = $1::uuid AND action = 'details_edited'`, [id])).rows;
    expect(ev).toHaveLength(1);
    expect(ev[0].detail.city).toEqual({ from: "Laredo", to: "Nuevo Laredo" });
    await expect(u({ categories: ["Not A Real Industry"] })).rejects.toThrow(/not in the Industry list/);
    expect(await u({ city: "Nuevo Laredo" })).toEqual({ changed: 0 });
  });
  it("L.70.2: the company's default payment method (catalogs.payment_methods) is saved with history; an id that is no payment method is refused", async () => {
    const pm = (await db.query<{ id: string }>(`SELECT id::text FROM catalogs.payment_methods WHERE voided_at IS NULL ORDER BY sort_order LIMIT 1`)).rows[0]!.id;
    const id = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source) VALUES ('Zqd Pay Co', 'test') RETURNING id::text`)).rows[0]!.id;
    const u = (x: unknown) => updateCompanyDetails(db as unknown as pg.PoolClient, TEST_OWNER_USER_ID, id, companyDetailsSchema.parse(x));
    expect(await u({ payment_method_id: pm })).toEqual({ changed: 1 });
    expect((await db.query(`SELECT payment_method_id::text AS p FROM perfume.contact_companies WHERE id = $1::uuid`, [id])).rows[0].p).toBe(pm);
    const ev = (await db.query(`SELECT detail FROM perfume.lead_events WHERE entity_id = $1::uuid AND action = 'details_edited'`, [id])).rows;
    expect(ev.at(-1).detail.payment_method_id).toEqual({ from: null, to: pm });
    await db.query("SAVEPOINT fk");
    await expect(u({ payment_method_id: "00000000-0000-4000-8000-000000000009" })).rejects.toThrow(/foreign key/);
    await db.query("ROLLBACK TO SAVEPOINT fk");
    expect(await u({ payment_method_id: null })).toEqual({ changed: 1 });
  });

  it("owner 2026-11-29 18:59 CT: Relationship and Business type are retired — the editor no longer takes them", () => {
    for (const x of [{ relationships: ["Supplier"] }, { business_types: ["Wholesale"] }, { main_category: "Customer" }, { segment: "Perfume retail" }]) {
      expect(companyDetailsSchema.safeParse(x).success).toBe(false);
    }
  });

  it("owner 19:28 CT: Facebook, Instagram, LinkedIn, TikTok, X, WhatsApp, YouTube saved with the history row; blank clears", async () => {
    const id = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source) VALUES ('Zqs Co', 'test') RETURNING id::text`)).rows[0]!.id;
    const u = (x: unknown) => updateCompanyDetails(db as unknown as pg.PoolClient, TEST_OWNER_USER_ID, id, companyDetailsSchema.parse(x));
    const links = { facebook: "facebook.com/zqsco", instagram: "@zqsco", linkedin: "linkedin.com/company/zqsco", tiktok: "@zqsco", x_handle: "@zqsco",
      whatsapp: "+1 956 555 0100", youtube: "youtube.com/@zqsco" };
    expect(await u(links)).toEqual({ changed: 7 });
    expect((await db.query(`SELECT facebook, instagram, linkedin, tiktok, x_handle, whatsapp, youtube FROM perfume.contact_companies WHERE id = $1::uuid`, [id])).rows[0]).toEqual(links);
    const ev = (await db.query(`SELECT detail FROM perfume.lead_events WHERE entity_id = $1::uuid AND action = 'details_edited'`, [id])).rows;
    expect(ev[0].detail.facebook).toEqual({ from: null, to: "facebook.com/zqsco" });
    expect(await u({ tiktok: "" })).toEqual({ changed: 1 });
    expect((await db.query(`SELECT tiktok FROM perfume.contact_companies WHERE id = $1::uuid`, [id])).rows[0]).toEqual({ tiktok: null });
  });
});
