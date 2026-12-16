/**
 * PERFUME mail engine (owner 2026-11-25 17:29 CT): which rule a file belongs to, the list date, the Gmail search, what a
 * file is HELD for, and — on real Postgres, rolled back — a mailed CSV saved as the vendor's list through the Lists tab's
 * own import (to-the-cent total), replacing the vendor's old list; a half-size list held; the same file not imported twice.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../../test-helpers/db-fixture.js";
import { importList, upsertVendor } from "../desk.service.js";
import { importMailFile, listDateOf, looksLikePriceList, MIN_SHARE_OF_CURRENT, ruleFor, searchQuery, type MailRule } from "./engine.js";
import { attachmentsOf, Gmail, GMAIL_RATE_LIMIT_WAITS_MS, GmailApiError, header, senderAddress, type FetchLike, type GmailMessage } from "./gmail.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");
const rule = (p: Partial<MailRule>): MailRule => ({ id: p.id ?? "r", from_address: "", file_text: null, vendor_id: "v", special: false, ignore: false, ...p });

describe("mail from a sender with no rule", () => {
  it("only a file that reads as a price list waits for the owner; invoices and tickets are left alone", () => {
    expect(looksLikePriceList("Complete Wholesale List.xlsx", "Specials")).toBe(true);
    expect(looksLikePriceList("stock 11-26.pdf", "Weekly offer")).toBe(true);
    expect(looksLikePriceList("availability.csv", null)).toBe(true);
    expect(looksLikePriceList("FACTURA A1234.pdf", "CFDI emitido")).toBe(false);
    expect(looksLikePriceList("Invoice-4471.pdf", "Your Anthropic invoice")).toBe(false);
    expect(looksLikePriceList("BOL 88231.pdf", "Load 5531")).toBe(false);
    expect(looksLikePriceList("document.pdf", "Highway carrier onboarding")).toBe(false);
  });
});

// Owner 2026-11-30 Mail lists, 9:30 AM check: "135 emails · 9 failed" — Gmail 403 "Quota exceeded ... Units per minute per user".
describe("Gmail per-minute quota", () => {
  const QUOTA = JSON.stringify({ error: { code: 403, message: "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user'" } });
  const answer = (status: number, body: string) => ({ ok: status < 400, status, json: async () => JSON.parse(body), text: async () => body });
  it("waits and reads the message again instead of failing it", async () => {
    const seq = [answer(403, QUOTA), answer(429, "{}"), answer(200, JSON.stringify({ id: "m1" }))];
    const waits: number[] = [];
    const gmail = new Gmail("t", (async () => seq.shift()!) as unknown as FetchLike, async (ms) => { waits.push(ms); });
    expect(await gmail.message("m1")).toEqual({ id: "m1" });
    expect(waits).toEqual([2_000, 4_000]);
  });
  it("gives up after the last wait (62 s in all); a 403 that is not the quota fails at once", async () => {
    const waits: number[] = [];
    const always = new Gmail("t", (async () => answer(403, QUOTA)) as unknown as FetchLike, async (ms) => { waits.push(ms); });
    await expect(always.message("m1")).rejects.toBeInstanceOf(GmailApiError);
    expect(waits).toEqual([...GMAIL_RATE_LIMIT_WAITS_MS]);
    const denied = new Gmail("t", (async () => answer(403, "{\"error\":{\"message\":\"Insufficient Permission\"}}")) as unknown as FetchLike, async () => { throw new Error("must not wait"); });
    await expect(denied.message("m1")).rejects.toBeInstanceOf(GmailApiError);
  });
});

describe("which rule a mailed file belongs to", () => {
  const rules = [
    rule({ id: "dom", from_address: "@elegance.com", vendor_id: "eleg" }),
    rule({ id: "arabic", from_address: "@elegance.com", file_text: "ARABIC", vendor_id: "eleg-ar" }),
    rule({ id: "exact", from_address: "kanak@pcaperfume.com", vendor_id: "pca" }),
    rule({ id: "pca-dom", from_address: "@pcaperfume.com", vendor_id: "pca-other" }),
  ];
  it("an exact address beats its @domain; a file-name text beats a rule without one", () => {
    expect(ruleFor(rules, "kanak@pcaperfume.com", "PCA 11-24.xlsx")?.id).toBe("exact");
    expect(ruleFor(rules, "sales@pcaperfume.com", "PCA 11-24.xlsx")?.id).toBe("pca-dom");
    expect(ruleFor(rules, "ana@elegance.com", "ELEGANCE arabic 11-20.xlsx")?.id).toBe("arabic");
    expect(ruleFor(rules, "ana@elegance.com", "ELEGANCE 11-20.xlsx")?.id).toBe("dom");
    expect(ruleFor(rules, "someone@broker.com", "rate.pdf")).toBeNull();
  });
  it("the list date is the day in Laredo; the search covers the window and never the owner's sent mail", () => {
    expect(listDateOf(new Date("2026-11-25T03:30:00Z"))).toBe("2026-11-24");
    expect(listDateOf(new Date("2026-11-25T12:00:00Z"))).toBe("2026-11-25");
    expect(searchQuery(3)).toBe("has:attachment newer_than:3d -in:sent -in:drafts -in:trash {filename:xlsx filename:xls filename:csv filename:pdf filename:xlsm}");
    expect(searchQuery(0)).toContain("newer_than:1d");
    expect(searchQuery(400)).toContain("newer_than:60d");
  });
  it("Gmail message parts: the sender address and every attached file (nested multiparts included)", () => {
    const m: GmailMessage = { id: "m1", internalDate: "1795640000000", payload: {
      headers: [{ name: "From", value: "PCA Sales <Kanak@PCAperfume.com>" }, { name: "Subject", value: "Price list" }],
      parts: [{ mimeType: "text/plain", body: { data: "aGk" } }, { mimeType: "multipart/mixed", parts: [
        { filename: "PCA 11-24.xlsx", mimeType: "application/vnd.ms-excel", body: { attachmentId: "att1", size: 2048 } },
        { filename: "terms.csv", mimeType: "text/csv", body: { data: "YSxi", size: 3 } },
      ] }] } };
    expect(senderAddress(header(m, "from"))).toBe("kanak@pcaperfume.com");
    expect(attachmentsOf(m)).toEqual([
      { fileName: "PCA 11-24.xlsx", attachmentId: "att1", inlineData: null, size: 2048, mimeType: "application/vnd.ms-excel" },
      { fileName: "terms.csv", attachmentId: null, inlineData: "YSxi", size: 3, mimeType: "text/csv" },
    ]);
  });
});

describeIntegration("a mailed list saved through the Lists tab's import (real Postgres, rolled back)", () => {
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

  const csv = (n: number, cents = 1000) => Buffer.from(["UPC,Description,Price",
    ...Array.from({ length: n }, (_, i) => `81000009${String(i).padStart(5, "0")},MAILTEST ITEM ${i} EDT 100ML,${(cents / 100).toFixed(2)}`)].join("\n"));
  const meta = (fileName: string, messageId: string) => ({ messageId, fileName, sender: "list@mailtest.com", subject: "Price list", receivedAt: new Date("2026-11-25T13:00:00Z") });

  it("imports, replaces the old list, holds a half-size list, skips the same file twice", async () => {
    const v = await upsertVendor(db as never, TEST_OWNER_USER_ID, { name: "MAILTEST VENDOR", kind: "buy", short_name: "MTV" });
    await db.query(`INSERT INTO perfume.mail_accounts (email, refresh_token_enc, status) VALUES ('mailtest@tioperfumes.com', '\\x00'::bytea, 'connected')`);
    const ruleRow = (await db.query<{ id: string }>(`INSERT INTO perfume.mail_rules (from_address, vendor_id) VALUES ('list@mailtest.com', $1) RETURNING id`, [v.id])).rows[0];
    const old = await importList(db as never, TEST_OWNER_USER_ID, { vendor_id: v.id, list_date: "2026-11-20", file_name: "old.csv", source_kind: "csv",
      rows_read: 1, file_price_total_cents: 900, rows: [{ row_no: 1, description: "MAILTEST OLD EDT 100ML", price: "9.00" }] } as never);
    const ctx = { ownerUid: TEST_OWNER_USER_ID, runId: null, account: "mailtest@tioperfumes.com" };
    const r = { id: ruleRow.id, vendor_id: v.id, special: false };

    const a = await importMailFile(db as never, ctx, meta("MAILTEST 11-25.csv", "msg-1"), csv(10), r);
    expect(a.status).toBe("imported");
    expect([a.rowsRead, a.rowsSaved, a.totalCents]).toEqual([10, 10, 10_000]);
    expect(a.check?.totals_match).toBe(true);
    const lists = (await db.query<{ id: string; voided_at: string | null; list_date: string; file_name: string }>(
      `SELECT id, voided_at, list_date::text, file_name FROM perfume.price_lists WHERE vendor_id = $1 ORDER BY imported_at`, [v.id])).rows;
    expect(lists.find((l) => l.id === old.list_id)?.voided_at).not.toBeNull();
    const fresh = lists.find((l) => l.id === a.listId)!;
    expect([fresh.voided_at, fresh.list_date, fresh.file_name]).toEqual([null, "2026-11-25", "MAILTEST 11-25.csv · mail list@mailtest.com"]);

    // Recorded once; the same file again (another email) is a duplicate, nothing saved.
    await db.query(`INSERT INTO perfume.mail_files (account_email, external_gmail_message_id, file_name, sender, received_at, sha256, status, rule_id, vendor_id, list_id)
                    VALUES ($1, 'msg-1', 'MAILTEST 11-25.csv', 'list@mailtest.com', '2026-11-25T13:00:00Z', $2, 'imported', $3, $4, $5)`, [ctx.account, a.sha, ruleRow.id, v.id, a.listId]);
    const again = await importMailFile(db as never, ctx, meta("MAILTEST 11-25 (1).csv", "msg-2"), csv(10), r);
    expect([again.status, again.listId]).toEqual(["duplicate", a.listId]);
    // L.158e: an earlier mail of the same day never goes over the list in use (PNET 12-14 07:01 over 21:45).
    const earlier = await importMailFile(db as never, ctx, { ...meta("MAILTEST 11-25 early.csv", "msg-8"), receivedAt: new Date("2026-11-25T08:00:00Z") }, csv(11, 1000), r);
    expect(earlier.status).toBe("duplicate");
    expect(earlier.reason).toMatch(/a later mail/);

    // Under half the lines of the list in use → held, the list in use stays.
    const small = await importMailFile(db as never, ctx, meta("MAILTEST partial.csv", "msg-3"), csv(Math.floor(10 * MIN_SHARE_OF_CURRENT) - 1, 1100), r);
    expect(small.status).toBe("held");
    expect(small.reason).toMatch(/Less than half the lines/);
    expect((await db.query(`SELECT voided_at FROM perfume.price_lists WHERE id = $1`, [a.listId])).rows[0].voided_at).toBeNull();
    // "Import anyway" saves it.
    const forced = await importMailFile(db as never, ctx, meta("MAILTEST partial.csv", "msg-3"), csv(4, 1100), r, { force: true });
    expect(forced.status).toBe("imported");

    // A special list (Black Friday) is kept next to the list in use.
    const bf = await importMailFile(db as never, ctx, meta("MAILTEST BLACK FRIDAY.csv", "msg-4"), csv(2, 500), r);
    expect(bf.status).toBe("imported");
    expect((await db.query(`SELECT voided_at FROM perfume.price_lists WHERE id = $1`, [forced.listId])).rows[0].voided_at).toBeNull();
    expect((await db.query(`SELECT label FROM perfume.price_lists WHERE id = $1`, [bf.listId])).rows[0].label).toBe("Price list");

    // An OLDER email (weeks of mail are read newest first) never replaces the newest list and is not imported.
    const older = await importMailFile(db as never, ctx, { ...meta("MAILTEST 11-10.csv", "msg-7"), receivedAt: new Date("2026-11-10T15:00:00Z") }, csv(12, 1200), r);
    expect(older.status).toBe("duplicate");
    expect(older.reason).toMatch(/Older than the list in use \(2026-11-25\)/);
    expect(older.listId).toBeUndefined();
    expect((await db.query(`SELECT voided_at FROM perfume.price_lists WHERE id = $1`, [forced.listId])).rows[0].voided_at).toBeNull();

    // Held for the right reason, nothing saved: no columns, old .xls.
    expect((await importMailFile(db as never, ctx, meta("terms.csv", "msg-5"), Buffer.from("Terms,Notes,Contact\nNet 30,FOB,Ana\n"), r)).reason).toMatch(/No description and price columns/);
    expect((await importMailFile(db as never, ctx, meta("old.xls", "msg-6"), Buffer.from("x"), r)).reason).toMatch(/Old Excel/);

    // The same old .xls, its cells read in the owner's browser: read and saved with every check, recorded as source "xls".
    const xlsCells = { kind: "xls" as const, sheets: [{ name: "Sheet1", cells: [["UPC", "Description", "Price"],
      ...Array.from({ length: 10 }, (_, i) => [`81000009${String(i).padStart(5, "0")}`, `MAILTEST XLS ${i} EDT 100ML`, 12.5])] }] };
    const viaBrowser = await importMailFile(db as never, ctx, meta("MAILTEST PCA.xls", "msg-7"), Buffer.from("x"), r, { readInBrowser: xlsCells });
    expect([viaBrowser.status, viaBrowser.rowsRead, viaBrowser.rowsSaved, viaBrowser.totalCents]).toEqual(["imported", 10, 10, 12_500]);
    expect((await db.query(`SELECT source_kind FROM perfume.price_lists WHERE id = $1`, [viaBrowser.listId])).rows[0].source_kind).toBe("xls");
  });

  it("batch-inserts a large xls (>2000 rows) without skipping any rows", async () => {
    const v2 = await upsertVendor(db as never, TEST_OWNER_USER_ID, { name: "MAILTEST BIGBATCH VENDOR", kind: "buy", short_name: "MBB" });
    await db.query(`INSERT INTO perfume.mail_accounts (email, refresh_token_enc, status) VALUES ('bigbatch@tioperfumes.com', '\\x00'::bytea, 'connected') ON CONFLICT DO NOTHING`);
    const ruleRow2 = (await db.query<{ id: string }>(`INSERT INTO perfume.mail_rules (from_address, vendor_id) VALUES ('bigbatch@mailtest.com', $1) RETURNING id`, [v2.id])).rows[0];
    const ctx2 = { ownerUid: TEST_OWNER_USER_ID, runId: null, account: "bigbatch@tioperfumes.com" };
    const r2 = { id: ruleRow2.id, vendor_id: v2.id, special: false };
    const N = 2500;
    const bigCells = { kind: "xls" as const, sheets: [{ name: "Sheet1", cells: [["UPC", "Description", "Price"],
      ...Array.from({ length: N }, (_, i) => [`91000${String(i).padStart(8, "0")}`, `MAILTEST BIG ${i} EDT 100ML`, 10.0])] }] };
    const big = await importMailFile(db as never, ctx2, { messageId: "big-msg-1", fileName: "MAILTEST BIG PCA.xls", sender: "bigbatch@mailtest.com", subject: "Big list", receivedAt: new Date("2026-11-30T10:00:00Z") }, Buffer.from("x"), r2, { readInBrowser: bigCells });
    expect([big.status, big.rowsRead, big.rowsSaved]).toEqual(["imported", N, N]);
  });
});

describe("L.158c vendor lists in Spam are read", () => {
  it("the Gmail list call includes Spam; the search keeps Trash out", async () => {
    const { readFileSync } = await import("node:fs");
    const g = readFileSync(new URL("./gmail.ts", import.meta.url), "utf8");
    expect(g).toContain("includeSpamTrash=true");
    expect(searchQuery(3)).toContain("-in:trash");
  });
});
