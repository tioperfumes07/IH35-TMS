/** Owner 2026-12-11 11:42 CT: "How it started" = Sends list › Email › They just email; leaked = "Leaked — company · person · email". */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { howStartedBulkSchema, howStartedKindSql, howStartedSql } from "./how-started.js";
import { setHowStarted } from "./company-people.service.js";
import { getContact } from "./contacts.service.js";

describe("bulk input", () => {
  it("takes only the four labels", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    expect(howStartedBulkSchema.safeParse({ items: [{ person_id: id, how_started: "Sends list" }] }).success).toBe(true);
    expect(howStartedBulkSchema.safeParse({ items: [{ person_id: id, how_started: "Email + Copied on a vendor email" }] }).success).toBe(false);
  });
});

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("how it started (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  const co = async (name: string) => (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source) VALUES ($1, 'ZZHOW') RETURNING id::text`, [name])).rows[0]!.id;
  const person = async (company: string, email: string, name: string | null, how: string | null = null) =>
    (await db.query<{ id: string }>(`INSERT INTO perfume.contact_people (company_id, email, name, how_started) VALUES ($1, $2, $3, $4) RETURNING id::text`, [company, email, name, how])).rows[0]!.id;
  const label = async (id: string) => (await db.query<{ h: string }>(`SELECT ${howStartedSql()} AS h FROM perfume.contact_companies co WHERE co.id = $1`, [id])).rows[0]!.h;

  it("company label: Sends list › Email › They just email; leaked names who leaked it", async () => {
    const a = await co("ZZHow Lists"); await person(a, "a1@zzhow-a.com", "A1", "They just email"); const a2 = await person(a, "a2@zzhow-a.com", "A2", "Email");
    expect(await label(a)).toBe("Email");
    expect(await setHowStarted(db as never, TEST_OWNER_USER_ID, [{ person_id: a2, how_started: "Sends list" }])).toEqual({ changed: 1, unchanged: 0 });
    expect(await label(a)).toBe("Sends list");

    const leaker = await co("ZZHow Leaker Perfumes"); await person(leaker, "seller@zzhow-leaker.com", "Sam Seller", "Email");
    const b = await co("ZZHow Buyer"); const bp = await person(b, "buyer@zzhow-b.com", "Bea", "Leaked");
    await db.query(`INSERT INTO perfume.contact_origins (company_id, person_id, occurred_on, how, source, sender_email)
                    VALUES ($1, $2, '2024-05-01', 'Copied on vendor email', 'Copied by Zzhowleaker', 'seller@zzhow-leaker.com')`, [b, bp]);
    expect(await label(b)).toBe("Leaked — ZZHow Leaker Perfumes · Sam Seller · seller@zzhow-leaker.com");
    const kind = (await db.query<{ h: string }>(`SELECT ${howStartedKindSql()} AS h FROM perfume.contact_companies co WHERE co.id = $1`, [b])).rows[0]!.h;
    expect(kind).toBe("Leaked");
    const c = await co("ZZHow Phone Only");
    await db.query(`INSERT INTO perfume.contact_origins (company_id, occurred_on, how, source) VALUES ($1, '2020-01-01', 'Phone contacts', 'Phone contacts · iPhone'), ($1, '2019-01-01', 'Phone E.164 repair', 'repair')`, [c]);
    expect(await label(c)).toBe("Phone contacts");
    const view = await getContact(db as never, b);
    expect(view?.people.find((p: { id: string }) => p.id === bp)?.how_started).toBe("Leaked — ZZHow Leaker Perfumes · Sam Seller · seller@zzhow-leaker.com");
  });
});
