/** R108.1 guard: (pure) localMatchesName + (integration) namePeople amyc→Amy Clegg; role addresses skip. */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { localMatchesName, namePeople } from "./name-people.service.js";

// ─── pure unit tests (no DB) ───────────────────────────────────────────────
describe("localMatchesName", () => {
  it.each([
    ["amyc", "Amy Clegg", true],
    ["amyclegg", "Amy Clegg", true],
    ["aclegg", "Amy Clegg", true],
    ["amy", "Amy Clegg", true],
    ["clegg", "Amy Clegg", true],       // last name alone (len ≥4)
    ["amycle", "Amy Clegg", true],      // 6-char prefix of amyclegg
    ["info", "Amy Clegg", false],       // too short / no match
    ["bob", "Amy Clegg", false],
    ["sales", "Amy Clegg", false],
    ["amyc", "Bob Smith", false],
    ["john.doe", "John Doe", true],     // dotted format stripped to johndoe → johndoe == john+doe ✓
  ])("(%s, %s) → %s", (local, name, expected) => {
    expect(localMatchesName(local, name)).toBe(expected);
  });
});

// ─── integration (real Postgres, rolled back) ─────────────────────────────
describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("namePeople integration (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  it("names amyc@thefragranceshop.co.uk from website schema.org Person markup", async () => {
    // Insert a test company + person with no name
    const co = (await db.query(`INSERT INTO perfume.contact_companies (name, website, created_by) VALUES ('R108-Test-TFS', 'https://www.thefragranceshop.co.uk', $1::uuid) RETURNING id::text`, [TEST_OWNER_USER_ID])).rows[0];
    const p = (await db.query(`INSERT INTO perfume.contact_people (company_id, email, found_in, how_started, created_by) VALUES ($1::uuid, 'amyc@thefragranceshop.co.uk', 'test', 'test', $2::uuid) RETURNING id::text`, [co.id, TEST_OWNER_USER_ID])).rows[0];

    // Mock fetchImpl: returns schema.org Person markup for Amy Clegg
    const mockHtml = `<html><script type="application/ld+json">{"@type":"Person","name":"Amy Clegg","jobTitle":"Assistant Buyer"}</script></html>`;
    const mockFetch = async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "text/html" }), text: async () => mockHtml, json: async () => ({}) } as unknown as Response);

    const result = await namePeople(db as unknown as pg.PoolClient, TEST_OWNER_USER_ID, { limit: 10 }, mockFetch);
    const named = result.rows.find((r) => r.email === "amyc@thefragranceshop.co.uk");
    expect(named).toBeDefined();
    expect(named!.name).toBe("Amy Clegg");
    expect(named!.source).toBe("website");

    // Verify persisted
    const row = (await db.query(`SELECT name FROM perfume.contact_people WHERE id = $1::uuid`, [p.id])).rows[0];
    expect(row.name).toBe("Amy Clegg");
  });

  it("role address (info@) is skipped — never gets a person name", async () => {
    const co2 = (await db.query(`INSERT INTO perfume.contact_companies (name, website, created_by) VALUES ('R108-Test-InfoCo', 'https://www.thefragranceshop.co.uk', $1::uuid) RETURNING id::text`, [TEST_OWNER_USER_ID])).rows[0];
    await db.query(`INSERT INTO perfume.contact_people (company_id, email, found_in, how_started, created_by) VALUES ($1::uuid, 'info@thefragranceshop.co.uk', 'test', 'test', $2::uuid)`, [co2.id, TEST_OWNER_USER_ID]);

    const mockHtml = `<html><script type="application/ld+json">{"@type":"Person","name":"Amy Clegg","jobTitle":"Assistant Buyer"}</script></html>`;
    const mockFetch = async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "text/html" }), text: async () => mockHtml, json: async () => ({}) } as unknown as Response);

    const result = await namePeople(db as unknown as pg.PoolClient, TEST_OWNER_USER_ID, { limit: 10 }, mockFetch);
    const info = result.rows.find((r) => r.email === "info@thefragranceshop.co.uk");
    expect(info).toBeUndefined(); // role address → not named
    const skipped = result.without_name.find((r) => r.email === "info@thefragranceshop.co.uk");
    expect(skipped).toBeDefined();
  });
});
