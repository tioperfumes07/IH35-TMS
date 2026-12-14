/** ROUND 141.1 — bulk company export, the completeness count, contacts/view paging. No database: a stand-in applies the same predicates the SQL names. */
import { describe, expect, it } from "vitest";
import { BUSINESS_RECORDS_SQL, exportArchivedCompanies, SET_ASIDE_COMPANY_SQL } from "./contacts-export.service.js";
import { blankSql, completenessQuery, contactsCompleteness, exportCompanies, exportQuery, EXPORT_PAGE_MAX, LIVE_COMPANY_SQL, NAMED_PERSON_SQL, pageView,
  viewPageQuery, VIEW_PAGE_MAX } from "./contacts-export.service.js";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
type Co = { id: string; name: string; phone: string | null; address: string | null; website: string | null; archived_at: string | null; merged_into_id: string | null; updated_at: string;
  source_kind: string | null; people: Array<{ name: string | null; email: string | null; archived_at: string | null }> };
const isBlank = (v: string | null) => v == null || v.trim() === "" || v.trim().toLowerCase() === "not verified";
const named = (p: Co["people"][number]) => p.archived_at == null && !isBlank(p.name) && !p.name!.includes("@");

/** Answers the two statements of the service with the semantics their SQL text declares (asserted below). */
function fakeDb(all: Co[]) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const query = async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    const live = all.filter((c) => c.archived_at == null && c.merged_into_id == null);
    if (/FROM perfume\.contact_companies co\s+LEFT JOIN LATERAL/.test(sql)) {
      const [since, cursor, limit] = params as [string | null, string | null, number];
      const rows = live.filter((c) => (since == null || c.updated_at >= since) && (cursor == null || c.id > cursor)).sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, limit)
        .map((c) => ({ id: c.id, name: c.name, name_is_email: c.name.includes("@"), phone: c.phone, other_phones: [], address: c.address, city: null, state: null, zip: null, country: null,
          website: c.website, facebook: null, instagram: null, role: null, source_kind: c.source_kind, merged_into_id: null, archived_at: null,
          people_count: c.people.filter((p) => p.archived_at == null).length, named_people_count: c.people.filter(named).length,
          emails: c.people.filter((p) => p.archived_at == null && p.email).map((p) => p.email!).sort().slice(0, 5), updated_at: c.updated_at }));
      return { rows };
    }
    if (/WITH live AS/.test(sql)) {
      const kind = params[0] as string | null;
      const set = live.filter((c) => kind == null || c.source_kind === kind);
      const f = (fn: (c: Co) => boolean) => String(set.filter(fn).length);
      return { rows: [{ total_live: String(set.length), complete: f((c) => !isBlank(c.phone) && !isBlank(c.address) && !isBlank(c.website) && c.people.some(named)),
        missing_phone: f((c) => isBlank(c.phone)), missing_address: f((c) => isBlank(c.address)), missing_website: f((c) => isBlank(c.website)),
        no_named_person: f((c) => !c.people.some(named)), email_named: f((c) => c.name.includes("@")) }] };
    }
    throw new Error(`unexpected statement: ${sql.slice(0, 80)}`);
  };
  return { db: { query } as never, calls };
}
const co = (n: number, over: Partial<Co> = {}): Co => ({ id: id(n), name: `Company ${n}`, phone: "305 555 0100", address: "1 Main St", website: "https://c.test", archived_at: null,
  merged_into_id: null, updated_at: "2026-12-01T00:00:00.000Z", source_kind: "Research", people: [{ name: "Ana Buyer", email: `a${n}@c.test`, archived_at: null }], ...over });

describe("the SQL names the rules", () => {
  it("blank is NULL, empty, or the literal Not verified", () => {
    expect(blankSql("co.phone")).toBe("(co.phone IS NULL OR btrim(co.phone) = '' OR lower(btrim(co.phone)) = 'not verified')");
  });
  it("live excludes archived and merged companies; a named person is not archived, not blank, not an email", () => {
    expect(LIVE_COMPANY_SQL).toBe("co.archived_at IS NULL AND co.merged_into_id IS NULL");
    expect(NAMED_PERSON_SQL).toContain("p.archived_at IS NULL");
    expect(NAMED_PERSON_SQL).toContain("p.name NOT LIKE '%@%'");
    expect(NAMED_PERSON_SQL).toContain("lower(btrim(p.name)) = 'not verified'");
  });
  it("both statements carry the live predicate, and the export is keyset-paged on id", async () => {
    const { db, calls } = fakeDb([co(1)]);
    await exportCompanies(db, exportQuery.parse({})); await contactsCompleteness(db, completenessQuery.parse({}));
    for (const c of calls) expect(c.sql).toContain(LIVE_COMPANY_SQL);
    expect(calls[0]!.sql).toMatch(/co\.id > \$2::uuid\)\s+ORDER BY co\.id\s+LIMIT \$3/);
    expect(calls[0]!.params).toEqual([null, null, EXPORT_PAGE_MAX + 1]);
    expect(calls[1]!.sql).toContain(blankSql("co.phone"));
    expect(calls[1]!.sql).toContain(blankSql("co.address"));
    expect(calls[1]!.sql).toContain(blankSql("co.website"));
  });
});

describe("company export", () => {
  it("paging returns every live company exactly once; merged and archived are left out", async () => {
    const all = Array.from({ length: 4321 }, (_, i) => co(i + 1));
    all[10]!.archived_at = "2026-12-10T00:00:00.000Z"; all[20]!.merged_into_id = id(1);
    const { db } = fakeDb(all);
    const seen: string[] = []; let cursor: string | undefined; const sizes: number[] = [];
    do { const r = await exportCompanies(db, exportQuery.parse({ cursor })); sizes.push(r.rows.length); seen.push(...r.rows.map((x) => x.id)); cursor = r.next_cursor ?? undefined; } while (cursor);
    expect(sizes).toEqual([2000, 2000, 319]);
    expect(new Set(seen).size).toBe(4319);
    expect(seen).not.toContain(id(11)); expect(seen).not.toContain(id(21));
  });
  it("a page that ends exactly on the last row has no next cursor; since narrows by updated_at", async () => {
    const { db } = fakeDb([co(1), co(2, { updated_at: "2026-12-14T05:00:00.000Z" })]);
    expect(await exportCompanies(db, exportQuery.parse({ limit: 2 }))).toMatchObject({ next_cursor: null });
    expect((await exportCompanies(db, exportQuery.parse({ limit: 1 }))).next_cursor).toBe(id(1));
    expect((await exportCompanies(db, exportQuery.parse({ since: "2026-12-14T00:00:00.000Z" }))).rows.map((r) => r.id)).toEqual([id(2)]);
  });
  it("carries the email-name flag, people counts and at most five emails", async () => {
    const people = Array.from({ length: 7 }, (_, i) => ({ name: i === 0 ? "Ana Buyer" : i === 1 ? "info@x.test" : null, email: `p${i}@x.test`, archived_at: null }));
    const { db } = fakeDb([co(1, { name: "ana@x.test", people })]);
    expect((await exportCompanies(db, exportQuery.parse({}))).rows[0]).toMatchObject({ name_is_email: true, people_count: 7, named_people_count: 1, emails: ["p0@x.test", "p1@x.test", "p2@x.test", "p3@x.test", "p4@x.test"] });
  });
  it("refuses a page over 2,000, a cursor that is not an id, and a since that is not a time", () => {
    expect(exportQuery.safeParse({ limit: 2001 }).success).toBe(false);
    expect(exportQuery.safeParse({ cursor: "12" }).success).toBe(false);
    expect(exportQuery.safeParse({ since: "yesterday" }).success).toBe(false);
  });
});

describe("completeness", () => {
  it("counts blank and Not verified alike; archived and merged companies are not counted", async () => {
    const { db } = fakeDb([co(1), co(2, { phone: "Not verified" }), co(3, { phone: null, address: " " }), co(4, { website: "not verified", people: [{ name: "x@y.test", email: "x@y.test", archived_at: null }] }),
      co(5, { name: "lead@z.test", people: [] }), co(6, { phone: null, archived_at: "2026-12-10T00:00:00.000Z" }), co(7, { phone: null, merged_into_id: id(1) })]);
    expect(await contactsCompleteness(db, completenessQuery.parse({}))).toEqual({ source_kind: null, total_live: 5, complete: 1, missing_phone: 2, missing_address: 1, missing_website: 1,
      no_named_person: 2, email_named: 1 });
  });
  it("narrows to one source kind", async () => {
    const { db, calls } = fakeDb([co(1), co(2, { source_kind: "Leaked email" })]);
    expect((await contactsCompleteness(db, completenessQuery.parse({ source_kind: "Leaked email" }))).total_live).toBe(1);
    expect(calls[0]!.params).toEqual(["Leaked email"]);
  });
});

describe("contacts/view paging", () => {
  const rows = Array.from({ length: 4500 }, (_, i) => i);
  it("with no limit and no cursor the answer is every row, as before", () => {
    expect(pageView(rows, viewPageQuery.parse({}))).toEqual({ rows });
  });
  it("a limit over 2,000 is capped, and the cursor walks every row once", () => {
    const seen: number[] = []; let cursor: string | undefined;
    do { const p = pageView(rows, viewPageQuery.parse({ limit: 10000, cursor })); expect(p.rows.length).toBeLessThanOrEqual(VIEW_PAGE_MAX); expect(p.total).toBe(4500); seen.push(...p.rows); cursor = p.next_cursor ?? undefined; } while (cursor);
    expect(seen).toEqual(rows);
  });
});

describe("ROUND 144.2 — archived=1 exports the set-aside companies", () => {
  const capture = (rows: Array<{ id: string }>) => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    return { calls, db: { query: async (sql: string, params: unknown[] = []) => { calls.push({ sql, params }); return { rows: rows.slice(0, params[2] as number) }; } } as never };
  };
  it("the query accepts only archived=1", () => {
    expect(exportQuery.parse({ archived: "1" }).archived).toBe("1");
    expect(exportQuery.parse({}).archived).toBeUndefined();
    expect(exportQuery.safeParse({ archived: "true" }).success).toBe(false);
  });
  it("reads archived, un-merged companies only, never the live predicate, keyset-paged on id, and writes nothing", async () => {
    const { db, calls } = capture([]);
    await exportArchivedCompanies(db, exportQuery.parse({ archived: "1" }));
    const sql = calls[0]!.sql;
    expect(SET_ASIDE_COMPANY_SQL).toBe("co.archived_at IS NOT NULL AND co.merged_into_id IS NULL");
    expect(sql).toContain(SET_ASIDE_COMPANY_SQL);
    expect(sql).not.toContain(LIVE_COMPANY_SQL);
    expect(sql).toMatch(/co\.id > \$2::uuid\)\s+ORDER BY co\.id\s+LIMIT \$3/);
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);
    expect(calls[0]!.params).toEqual([null, null, EXPORT_PAGE_MAX + 1]);
  });
  it("people archived with the company are still read: no archived-people filter on emails or names", async () => {
    const { db, calls } = capture([]);
    await exportArchivedCompanies(db, exportQuery.parse({ archived: "1" }));
    expect(calls[0]!.sql).not.toContain("p.archived_at IS NULL");
    for (const col of ["emails", "people", "has_quote", "has_sales_order", "has_purchase_order", "was_sent_a_mailing", "research_applied_last_36h", "in_leaked_list",
      "from_owner_phone_contact", "set_aside_action", "set_aside_how", "set_aside_from_upload", "set_aside_by"]) expect(calls[0]!.sql).toContain(`AS ${col}`);
  });
  it("pages: one extra row is asked for, and next_cursor is the last id of the page", async () => {
    const { db, calls } = capture([{ id: id(1) }, { id: id(2) }, { id: id(3) }]);
    const first = await exportArchivedCompanies(db, exportQuery.parse({ archived: "1", limit: 2 }));
    expect(calls[0]!.params[2]).toBe(3);
    expect(first.rows.map((r) => r.id)).toEqual([id(1), id(2)]);
    expect(first.next_cursor).toBe(id(2));
    const last = await exportArchivedCompanies(capture([{ id: id(3) }]).db, exportQuery.parse({ archived: "1", limit: 2, cursor: id(2) }));
    expect(last.next_cursor).toBeNull();
  });
});

describe("ROUND 146.2 — records=1 adds the hard business records of each live company", () => {
  it("the query accepts only records=1, and without it the statement is the one it was", async () => {
    expect(exportQuery.parse({ records: "1" }).records).toBe("1");
    expect(exportQuery.safeParse({ records: "yes" }).success).toBe(false);
    const { db, calls } = fakeDb([co(1)]);
    await exportCompanies(db, exportQuery.parse({}));
    expect(calls[0]!.sql).not.toContain("AS quotes");
  });
  it("with records=1 the same live rows come back and the statement counts both sides of the business, reading only", async () => {
    const { db, calls } = fakeDb([co(1), co(2, { archived_at: "2026-12-01T00:00:00.000Z" })]);
    const r = await exportCompanies(db, exportQuery.parse({ records: "1" }));
    expect(r.rows.map((x) => x.id)).toEqual([id(1)]);
    const sql = calls[0]!.sql;
    expect(sql).toContain(LIVE_COMPANY_SQL);
    for (const col of ["approved", "quotes", "sales_orders", "mailings_sent", "purchase_orders", "vendor_price_lists", "has_vendor_record"]) expect(sql).toContain(`AS ${col}`);
    expect(BUSINESS_RECORDS_SQL).toContain("perfume.quotes q WHERE q.company_id = co.id");
    expect(BUSINESS_RECORDS_SQL).toContain("perfume.purchase_orders po ON po.vendor_id = v.id");
    expect(BUSINESS_RECORDS_SQL).toContain("perfume.price_lists pl ON pl.vendor_id = v.id");
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);
  });
});
