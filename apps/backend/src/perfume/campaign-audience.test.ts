/**
 * CAMPAIGN AUDIENCE GUARD (L.44.1) — 1 deleted + 1 opted-out + 1 no-email + 2 good → audience 2, left out 3.
 * Real Postgres, rolled back. Verifies that archived companies, opted-out persons and phone-only persons
 * are never in the audience and are counted in left_out.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { audienceOf } from "./campaigns.service.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");
describeIntegration("campaign audience guard — deleted / opted-out / no-email excluded (real Postgres, rolled back)", () => {
  let db: pg.Client;
  const SOURCE = "AUDTEST";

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

  it("audience 2, left out 3: deleted company excluded; opted-out person excluded; no-email (phone-only) excluded", async () => {
    // ── insert 5 companies ──────────────────────────────────────────────────────
    // 1. Deleted (archived_at IS NOT NULL)
    const { rows: [del] } = await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, archived_at) VALUES ('AUDTEST Deleted Co', $1, now()) RETURNING id::text`, [SOURCE]);
    await db.query(
      `INSERT INTO perfume.contact_people (company_id, name, email) VALUES ($1::uuid, 'Del Person', 'del@audtest.test')`, [del!.id]);

    // 2. Opted-out person
    const { rows: [opted] } = await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source) VALUES ('AUDTEST OptedOut Co', $1) RETURNING id::text`, [SOURCE]);
    await db.query(
      `INSERT INTO perfume.contact_people (company_id, name, email, opted_out_at) VALUES ($1::uuid, 'Opted Person', 'opted@audtest.test', now())`, [opted!.id]);

    // 3. Phone-only (no email)
    const { rows: [phone] } = await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source) VALUES ('AUDTEST PhoneOnly Co', $1) RETURNING id::text`, [SOURCE]);
    await db.query(
      `INSERT INTO perfume.contact_people (company_id, name, phones) VALUES ($1::uuid, 'Phone Person', ARRAY['867-000-0001'])`, [phone!.id]);

    // 4. Good company A
    const { rows: [goodA] } = await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source) VALUES ('AUDTEST Good A', $1) RETURNING id::text`, [SOURCE]);
    await db.query(
      `INSERT INTO perfume.contact_people (company_id, name, email) VALUES ($1::uuid, 'Good A Person', 'gooda@audtest.test')`, [goodA!.id]);

    // 5. Good company B
    const { rows: [goodB] } = await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source) VALUES ('AUDTEST Good B', $1) RETURNING id::text`, [SOURCE]);
    await db.query(
      `INSERT INTO perfume.contact_people (company_id, name, email) VALUES ($1::uuid, 'Good B Person', 'goodb@audtest.test')`, [goodB!.id]);

    // ── compute audience (sources filter = AUDTEST only) ──────────────────────
    const aud = await audienceOf(db as never, { sources: [SOURCE] });

    expect(aud.recipients.length, "2 good companies → 2 recipients").toBe(2);
    expect(aud.recipients.map((r) => r.email).sort()).toEqual(["gooda@audtest.test", "goodb@audtest.test"]);
    expect(aud.deleted, "1 deleted company").toBe(1);
    expect(aud.opted_out, "1 opted-out person").toBe(1);
    expect(aud.phone_only, "1 phone-only person").toBe(1);
    expect(aud.left_out, "left_out = deleted + opted_out + phone_only = 3").toBe(3);
    expect(aud.hkg_left_out).toBe(0);

    // Ricardo (HKG) 2026-11-23: no HKG emails — an HKG person on any company is never a recipient.
    await db.query(`INSERT INTO perfume.contact_people (company_id, name, email) VALUES ($1::uuid, 'HKG Person', 'someone@hkgdutyfree.com')`, [goodA!.id]);
    const aud2 = await audienceOf(db as never, { sources: [SOURCE] });
    expect(aud2.recipients.map((r) => r.email).sort()).toEqual(["gooda@audtest.test", "goodb@audtest.test"]);
    expect(aud2.hkg_left_out).toBe(1);
    expect(aud2.left_out).toBe(4);
  });
});
