/**
 * ROUND 103.4 — LinkedIn store guard
 * Rules: blank title gets filled, a typed title is kept, matched=false changes nothing but the review row.
 * Real Postgres, one transaction rolled back; test rows only (ZZR-LI…), never prod data.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { setLinkedin } from "./linkedin.service.js";

const U = TEST_OWNER_USER_ID;
const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");

describeIntegration("LinkedIn store (real Postgres, rolled back)", () => {
  let db: pg.Client;
  let coId: string;
  let p1Id: string; // blank title
  let p2Id: string; // typed title
  let p3Id: string; // mismatched company

  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");

    const co = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source) VALUES ('ZZR-LI Test Co', 'Email') RETURNING id`,
    )).rows[0]!;
    coId = co.id;

    const r1 = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_people (company_id, name, email, created_by) VALUES ($1::uuid, 'LI Person Blank Title', 'li-blank@zzrtest.com', $2::uuid) RETURNING id`,
      [coId, U],
    )).rows[0]!;
    p1Id = r1.id;

    const r2 = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_people (company_id, name, email, title, created_by) VALUES ($1::uuid, 'LI Person Typed Title', 'li-typed@zzrtest.com', 'CEO', $2::uuid) RETURNING id`,
      [coId, U],
    )).rows[0]!;
    p2Id = r2.id;

    const r3 = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_people (company_id, name, email, created_by) VALUES ($1::uuid, 'LI Person Mismatch', 'li-mismatch@zzrtest.com', $2::uuid) RETURNING id`,
      [coId, U],
    )).rows[0]!;
    p3Id = r3.id;
  });

  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  it("blank title gets filled from LinkedIn", async () => {
    const r = await setLinkedin(db as never, U, [{
      person_id: p1Id,
      url: "https://linkedin.com/in/li-blank-test",
      title: "Area Manager",
      location: "Miami, FL",
      company_on_linkedin: "ZZR-LI Test Co",
      matched: true,
    }]);
    expect(r.written).toBe(1);
    expect(r.mismatched).toBe(0);
    const row = (await db.query(`SELECT title, linkedin_title, linkedin_url, linkedin_location FROM perfume.contact_people WHERE id = $1`, [p1Id])).rows[0];
    expect(row.title).toBe("Area Manager");        // filled because it was blank
    expect(row.linkedin_title).toBe("Area Manager");
    expect(row.linkedin_url).toBe("https://linkedin.com/in/li-blank-test");
    expect(row.linkedin_location).toBe("Miami, FL");
  });

  it("typed title is kept — LinkedIn title does not overwrite it", async () => {
    const r = await setLinkedin(db as never, U, [{
      person_id: p2Id,
      url: "https://linkedin.com/in/li-typed-test",
      title: "Chief Executive Officer",
      location: "New York, NY",
      company_on_linkedin: "ZZR-LI Test Co",
      matched: true,
    }]);
    expect(r.written).toBe(1);
    const row = (await db.query(`SELECT title, linkedin_title FROM perfume.contact_people WHERE id = $1`, [p2Id])).rows[0];
    expect(row.title).toBe("CEO");                  // unchanged — owner typed this
    expect(row.linkedin_title).toBe("Chief Executive Officer"); // stored separately
  });

  it("matched=false writes only a review contact_origins row, never profile fields", async () => {
    const r = await setLinkedin(db as never, U, [{
      person_id: p3Id,
      url: "https://linkedin.com/in/li-mismatch-test",
      title: "Sales Director",
      location: "Houston, TX",
      company_on_linkedin: "SOME OTHER COMPANY",
      matched: false,
    }]);
    expect(r.mismatched).toBe(1);
    expect(r.written).toBe(0);
    // Profile fields must be untouched
    const row = (await db.query(`SELECT title, linkedin_url, linkedin_title FROM perfume.contact_people WHERE id = $1`, [p3Id])).rows[0];
    expect(row.title).toBeNull();
    expect(row.linkedin_url).toBeNull();
    expect(row.linkedin_title).toBeNull();
    // But a contact_origins row should exist
    const origin = (await db.query(`SELECT detail FROM perfume.contact_origins WHERE person_id = $1 AND how = 'LinkedIn'`, [p3Id])).rows[0];
    expect(origin?.detail).toMatch(/MISMATCH/);
  });
});
