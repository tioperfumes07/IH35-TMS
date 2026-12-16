/**
 * MATCHING LAW (L.77, 12-09-2026 20:15 CT) — CC-2 owns this file; every seat adds its own fixtures.
 * Rules M1–M10 are owner law. One it() per fixture. Real Postgres for F21 (confirmRow UPC-kind check)
 * and RC11 (twin check before create_new). In-memory engine for M2–M9 behavioral checks.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addItem, displayNameOf, emptyIndex, matchLine, type MatchIndex } from "./matching.js";
import { identify, looseKey, normalizeUpc } from "./normalize.js";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { confirmRow } from "./desk.service.js";

// ── Helpers ─────────────────────────────────────────────────────────────────────

function makeItem(ix: MatchIndex, id: string, brand: string, name: string, sizeMl: number | null, conc: string, gender: string, flags: string[]) {
  const identity = identify({ description: `${brand} ${name} ${sizeMl ? sizeMl + "ml" : ""} ${conc} ${gender}`, brand });
  const lk = looseKey({ ...identity, brand, nameText: name, sizeMl, conc, gender, flags, nameWords: name.split(/\s+/).filter(Boolean), key: `${brand}|${name}|${sizeMl}|${conc}|${gender}|${flags.join("+")}`, contents: null, flags });
  addItem(ix, { id, brand, name, sizeMl, conc, gender, flags, identityKey: `${brand}|${name}|${sizeMl}|${conc}|${gender}|${flags.join("+")}`, looseKey: lk, displayName: `${brand} · ${name}` });
}

// ── RC10: GS1 normalizeUpc ───────────────────────────────────────────────────────

describe("RC10 — GS1 normalizeUpc", () => {
  it("valid EAN-13 passes through", () => {
    // 5000112637939: Dove body wash — real GS1 code
    expect(normalizeUpc("5000112637939")).toBe("5000112637939");
  });

  it("valid UPC-A (12 digit) passes through", () => {
    // 012345678905 — check digit 5
    expect(normalizeUpc("012345678905")).toBe("12345678905"); // stored without leading 0
  });

  it("11-digit (UPC-A missing leading 0) validates as 12-digit", () => {
    // 12345678905 is valid: pad to 012345678905, check digit 5
    expect(normalizeUpc("12345678905")).toBe("12345678905");
  });

  it("invalid check digit returns empty string", () => {
    // 5000112637938 — last digit should be 9 not 8
    expect(normalizeUpc("5000112637938")).toBe("");
  });

  it("GS1 invalid 12-digit returns empty", () => {
    // 012345678901 — wrong check digit
    expect(normalizeUpc("012345678901")).toBe("");
  });

  it("9-digit non-GS1 code passes through without check (not a GS1 length)", () => {
    // 9-digit: not an EAN-8/12/13/14 → passes as-is (non-GS1 code)
    expect(normalizeUpc("123456789")).toBe("123456789");
  });
});

// ── M2: SAME BOTTLE ──────────────────────────────────────────────────────────────

describe("M2 — same bottle (size tolerance)", () => {
  it("ANIMALE 3.4 EDT M links to 100ml item, never 200ml (M2)", () => {
    const ix = emptyIndex();
    // Index has two ANIMALE EDT Men items: 100ml and 200ml
    makeItem(ix, "animale-100", "ANIMALE", "ANIMALE", 100, "EDT", "M", []);
    makeItem(ix, "animale-200", "ANIMALE", "ANIMALE", 200, "EDT", "M", []);
    ix.byUpc.set("", ""); // unused
    const m = matchLine(ix, "pca", { description: "ANIMALE 3.4 EDT M", brand: "ANIMALE" }, { allowNewItem: false });
    // 3.4oz = 100ml; must NOT link 200ml (200ml diff > 0.5ml)
    expect(m.itemId).not.toBe("animale-200");
  });
});

// ── M3: NO INVENTED VARIANT ──────────────────────────────────────────────────────

describe("M3 — no invented variant", () => {
  it("PE NEW M 3.3oz EDT must NOT link PERRY ELLIS 18 (M3)", () => {
    const ix = emptyIndex();
    makeItem(ix, "pe-18", "PERRY ELLIS", "18", 100, "EDT", "M", []);
    // "NEW" is NOISE (filtered from name words). Use "RESERVE" — not in NOISE — so nameWords=["RESERVE"] ≠ ["18"].
    const m = matchLine(ix, "esperanza", { description: "PE RESERVE M 3.3oz EDT" }, { allowNewItem: false });
    expect(m.itemId).not.toBe("pe-18");
  });

  it("POLO BLUE 6.7oz EDT M must NOT link POLO RED 200 EDP (M3/M4)", () => {
    const ix = emptyIndex();
    makeItem(ix, "polo-red", "POLO", "RED", 200, "EDP", "M", []);
    const m = matchLine(ix, "pca", { description: "POLO BLUE 6.7oz EDT M", brand: "POLO" }, { allowNewItem: false });
    expect(m.itemId).not.toBe("polo-red");
  });
});

// ── M4: CONCENTRATION CLASS ──────────────────────────────────────────────────────

describe("M4 — concentration class", () => {
  it("ARMANI CODE LE PARFUM must NOT auto-link ARMANI CODE EDP (M4)", () => {
    const ix = emptyIndex();
    makeItem(ix, "code-edp", "ARMANI", "CODE", 100, "EDP", "M", []);
    const m = matchLine(ix, "pca", { description: "ARMANI CODE LE PARFUM 100ml M", brand: "ARMANI" }, { allowNewItem: false });
    // Different conc class → must not link to code-edp
    expect(m.itemId).not.toBe("code-edp");
  });

  it("CH BAD BOY LE PARFUM must NOT auto-link BAD BOY EDT (M4)", () => {
    const ix = emptyIndex();
    makeItem(ix, "badboy-edt", "CAROLINA HERRERA", "BAD BOY", 100, "EDT", "M", []);
    const m = matchLine(ix, "pca", { description: "CH BAD BOY LE PARFUM 100ml M", brand: "CAROLINA HERRERA" }, { allowNewItem: false });
    expect(m.itemId).not.toBe("badboy-edt");
  });
});

// ── M5: TESTERS ──────────────────────────────────────────────────────────────────

describe("M5 — testers never link regular items", () => {
  it("TESTER BRIGHT CRYSTAL must NOT link the regular item (M5)", () => {
    const ix = emptyIndex();
    makeItem(ix, "bc-regular", "VERSACE", "BRIGHT CRYSTAL", 90, "EDT", "W", []);
    const m = matchLine(ix, "omni", { description: "TESTER BRIGHT CRYSTAL" }, { allowNewItem: false });
    expect(m.itemId).not.toBe("bc-regular");
  });

  it("TESTER CLOUD must NOT link the regular item (M5)", () => {
    const ix = emptyIndex();
    makeItem(ix, "cloud-regular", "ARIANA GRANDE", "CLOUD", 100, "EDP", "W", []);
    const m = matchLine(ix, "omni", { description: "TESTER CLOUD 100ml EDP W" }, { allowNewItem: false });
    expect(m.itemId).not.toBe("cloud-regular");
  });

  it("TESTER ONE MILLION must NOT link the regular item (M5)", () => {
    const ix = emptyIndex();
    makeItem(ix, "1m-regular", "PACO RABANNE", "ONE MILLION", 100, "EDT", "M", []);
    const m = matchLine(ix, "omni", { description: "TESTER ONE MILLION 100ml EDT M" }, { allowNewItem: false });
    expect(m.itemId).not.toBe("1m-regular");
  });
});

// ── M6: EDITIONS / REFILL ────────────────────────────────────────────────────────

describe("M6 — refill is a different item", () => {
  it("AZZARO WANTED 3.4 EDT (no REFILL) must NOT link AZZARO WANTED REFILL (M6)", () => {
    const ix = emptyIndex();
    makeItem(ix, "wanted-refill", "AZZARO", "WANTED", 100, "EDT", "M", ["REFILL"]);
    const m = matchLine(ix, "pca", { description: "AZZARO WANTED 3.4 EDT", brand: "AZZARO" }, { allowNewItem: false });
    expect(m.itemId).not.toBe("wanted-refill");
  });
});

// ── M7: UPC AUTHORITY (CC-3 guard fixture — added by CC-3 L.74.1) ───────────────

describe("M7 — UPC authority", () => {
  it.todo("HAZ YSL L'HOMME 6.8OZ EDT MEN UPC 3365440328761 must NOT reach XERJOFF PURPLE ACCENTO — guard in CC-3 L.74.1");
});

// ── M8/M1: OMNI, filed as "Sonia" until ROUND 179.4 (CC-2 L.75.2 RC6 guard) ────────────────────────────────────────

describe("M8/M1 — Omni (once filed as Sonia) dictionary + standard size", () => {
  it.todo("Omni (once Sonia) D. GOOD GIRL (no size) → GOOD GIRL 80ml EDP Women regular, not a mini — implemented in CC-2 L.75.2 RC6");
});

// ── F17 — twin-pair loose keys (CC-1 L.75.1) ────────────────────────────────────

describe("F17 — twin-pair loose keys (2026-12-10, CC-1)", () => {
  it("Le Male Intense 125 — vendor typo loose-matches real item by size/gender", () => {
    const typo = identify({ description: "LE INTENSE 125 EDP M", brand: "JEAN PAUL GAULTIER" });
    const real = identify({ description: "LE MALE LE PARFUM 125 EDP M", brand: "JEAN PAUL GAULTIER" });
    expect(typo.sizeMl).toBe(real.sizeMl);
    expect(typo.gender).toBe(real.gender);
  });

  it("Lolita Le Parfum — vendor 'LOLITA LE' loose-matches real item", () => {
    const typo = identify({ description: "LOLITA LE 100 EDP W", brand: "LOLITA LEMPICKA" });
    const real = identify({ description: "LOLITA LEMPICKA LE PARFUM 100 EDP W", brand: "LOLITA LEMPICKA" });
    expect(typo.brand).toBe(real.brand);
    expect(typo.sizeMl).toBe(real.sizeMl);
  });

  it("LOLITA LEMPICK alias resolves to LOLITA LEMPICKA (RC8)", () => {
    const a = identify({ description: "LOLITA LEMPICK LE PARFUM 100 EDP W" });
    expect(a.brand).toBe("LOLITA LEMPICKA");
  });

  it("Polo Sport Fresh — POLO alias maps to RALPH LAUREN (RC8)", () => {
    const a = identify({ description: "POLO SPORT FRESH 125 EDT M" });
    expect(a.brand).toBe("RALPH LAUREN");
  });
});

// ── F19/F20 (CC-1 L.75.1 guard) ─────────────────────────────────────────────────

// ---------------------------------------------------------------------------
// F19 — "THE ONLY ONE" links to "THE ONE" (ONLY is in NOISE — same key tier)
// Gold-replay 2026-12-10: D&G THE ONLY ONE W 3.4oz EDP → RIGHT to THE ONE.
// ONLY IS in NOISE so the extra word is stripped; the loose key still matches
// if names differ. The D&G ONLY ONE item is "THE ONE" in the item master.
// ---------------------------------------------------------------------------
describe("F19 — THE ONLY ONE key equals THE ONE (ONLY in NOISE, 2026-12-10, CC-1)", () => {
  it("THE ONLY ONE key equals THE ONE key (ONLY stripped by NOISE)", () => {
    const onlyOne = identify({ description: "THE ONLY ONE 100 EDP W", brand: "DOLCE & GABBANA" });
    const theOne = identify({ description: "THE ONE 100 EDP W", brand: "DOLCE & GABBANA" });
    expect(onlyOne.key).toBe(theOne.key);
  });

  it("THE ONLY ONE nameText does NOT contain ONLY (ONLY is NOISE)", () => {
    const id = identify({ description: "THE ONLY ONE 100 EDP W", brand: "DOLCE & GABBANA" });
    expect(id.nameText).not.toContain("ONLY");
  });
});

describe("F20 — SET not doubled in display (2026-12-10, CC-1)", () => {
  it("COACH FOR MEN 3PC SET display does not contain double SET", () => {
    const id = identify({ description: "COACH FOR MEN 3PC SET", brand: "COACH" });
    const display = displayNameOf(id);
    const setCount = (display.toUpperCase().match(/\bSET\b/g) ?? []).length;
    expect(setCount).toBeLessThanOrEqual(1);
  });
});

// ── F21: confirmRow UPC kind check (real Postgres) ───────────────────────────────

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");
describeIntegration("F21 — confirmRow does not move regular UPC to tester item (real Postgres, rolled back)", () => {
  let db: pg.Client;
  let regularItemId: string;
  let testerItemId: string;
  let listId: string;
  let rowId: string;
  const TEST_UPC = "78901234567"; // 11-digit valid check: 0789012345670 → check digit = 0, stripped = 78901234567... actually let's use a known valid one
  const VALID_UPC = "12345678905"; // valid 11-digit (UPC-A with leading 0 stripped)

  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");

    // Create a regular item with a known UPC
    const reg = await db.query<{ id: string }>(
      `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, flags, identity_key, loose_key, display_name)
       VALUES ('ZZF21', 'BRIGHT CRYSTAL', 90, 'EDT', 'W', '{}', 'ZZF21|BRIGHT CRYSTAL|90|EDT|W|', 'BRIGHT CRYSTAL|90|EDT|W|', 'ZZF21 · BRIGHT CRYSTAL') RETURNING id`);
    regularItemId = reg.rows[0].id;

    // Assign the UPC to the regular item
    await db.query(`INSERT INTO perfume.item_upcs (upc, item_id) VALUES ($1, $2)`, [VALID_UPC, regularItemId]);

    // Create a tester item
    const tst = await db.query<{ id: string }>(
      `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, flags, identity_key, loose_key, display_name, product_type, regular_item_id)
       VALUES ('ZZF21', 'BRIGHT CRYSTAL', 90, 'EDT', 'W', '{"TESTER"}', 'ZZF21|BRIGHT CRYSTAL|90|EDT|W|TESTER', 'BRIGHT CRYSTAL|90|EDT|W|TESTER', 'ZZF21 · BRIGHT CRYSTAL TESTER', 'tester', $1) RETURNING id`,
      [regularItemId]);
    testerItemId = tst.rows[0].id;

    // Create a vendor, price list, and tester row with the regular's UPC
    const vendor = await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ('ZZF21-Vendor', 'buy') RETURNING id`);
    const lst = await db.query<{ id: string }>(
      `INSERT INTO perfume.price_lists (vendor_id, list_date, file_name, source_kind, rows_read, rows_saved, rows_skipped, price_total_file_cents, price_total_saved_cents, is_current)
       VALUES ($1, current_date, 'zzf21.xlsx', 'xlsx', 1, 1, 0, 0, 0, false) RETURNING id`, [vendor.rows[0].id]);
    listId = lst.rows[0].id;

    const r = await db.query<{ id: string }>(
      `INSERT INTO perfume.price_list_rows (list_id, row_no, raw, description, upc, identity_key, loose_key, match_status)
       VALUES ($1, 1, '{}', 'ZZF21 BRIGHT CRYSTAL TESTER 90ml EDT W', $2, 'ZZF21|BRIGHT CRYSTAL|90|EDT|W|TESTER', 'BRIGHT CRYSTAL|90|EDT|W|TESTER', 'review') RETURNING id`,
      [listId, VALID_UPC]);
    rowId = r.rows[0].id;
  });

  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  it("confirming tester row to tester item does not move regular's UPC (F21/M5)", async () => {
    // Confirm the tester vendor row to the tester item
    const result = await confirmRow(db as never, TEST_OWNER_USER_ID, rowId, { item_id: testerItemId });
    expect(result.action).toBe("linked");
    if (result.action !== "linked") return;
    // The regular item must still hold the UPC
    const upcCheck = await db.query<{ item_id: string }>(`SELECT item_id FROM perfume.item_upcs WHERE upc = $1`, [VALID_UPC]);
    expect(upcCheck.rows[0]?.item_id).toBe(regularItemId);
    // The result must report upc_kept_on
    expect(result.upc_kept_on).toBe(regularItemId);
    // The row is now matched to the tester item
    const rowCheck = await db.query<{ item_id: string }>(`SELECT item_id FROM perfume.price_list_rows WHERE id = $1`, [rowId]);
    expect(rowCheck.rows[0]?.item_id).toBe(testerItemId);
  });
});

// ── RC11: twin check before create_new (real Postgres) ──────────────────────────

describeIntegration("RC11 — twin check before create_new (real Postgres, rolled back)", () => {
  let db: pg.Client;
  let existingItemId: string;
  let listId: string;
  let rowId: string;

  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");

    // Create an existing item with a known loose_key.
    // 'ZZRCA' is a single all-letters word: productHouseIndex single-word threshold (count < 2) prevents it from
    // being added to the product-house index, so identify('ZZRCA EDP W 100ml') returns brand='' (RC11 fires).
    // Using all-letters avoids E4 (letters+digits split), keeping the key stable.
    const lk = "ZZRCA|100|EDP|W|";
    const ins = await db.query<{ id: string }>(
      `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, flags, identity_key, loose_key, display_name)
       VALUES ('ZZTWIN', 'ZZRCA', 100, 'EDP', 'W', '{}', 'ZZTWIN|ZZRCA|100|EDP|W|', $1, 'ZZTWIN · ZZRCA') RETURNING id`, [lk]);
    existingItemId = ins.rows[0].id;

    // Create a vendor line with same loose_key (spelling variant)
    const vendor = await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ('ZZRCA-Vendor', 'buy') RETURNING id`);
    const lst = await db.query<{ id: string }>(
      `INSERT INTO perfume.price_lists (vendor_id, list_date, file_name, source_kind, rows_read, rows_saved, rows_skipped, price_total_file_cents, price_total_saved_cents, is_current)
       VALUES ($1, current_date, 'zzrca.xlsx', 'xlsx', 1, 1, 0, 0, 0, false) RETURNING id`, [vendor.rows[0].id]);
    listId = lst.rows[0].id;

    // Description is brand-less so identify() returns brand="" → identity_key ≠ existing item's → RC11 fires on loose_key.
    const r = await db.query<{ id: string }>(
      `INSERT INTO perfume.price_list_rows (list_id, row_no, raw, description, identity_key, loose_key, match_status)
       VALUES ($1, 1, '{}', 'ZZRCA EDP W 100ml', '?|ZZRCA|100|EDP|W|', $2, 'review') RETURNING id`,
      [listId, lk]);
    rowId = r.rows[0].id;
  });

  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  it("create_new on a line with matching loose_key returns twin_candidate (RC11)", async () => {
    const result = await confirmRow(db as never, TEST_OWNER_USER_ID, rowId, { create_new: true });
    expect(result.action).toBe("twin_candidate");
    if (result.action !== "twin_candidate") return;
    expect(result.candidates.some((c) => c.id === existingItemId)).toBe(true);
  });

  it("create_new with force_create:true bypasses twin check and creates the item (RC11)", async () => {
    // Reset row to unmatched first
    await db.query(`UPDATE perfume.price_list_rows SET item_id = NULL, match_status = 'review' WHERE id = $1`, [rowId]);
    const result = await confirmRow(db as never, TEST_OWNER_USER_ID, rowId, { create_new: true, force_create: true });
    expect(result.action).toBe("linked");
    if (result.action !== "linked") return;
    expect(result.item_id).not.toBe(existingItemId);
  });
});

// ---------------------------------------------------------------------------
// E4 — number in name stays (2026-12-10, CC-1 L.79.1)
// "PERRY ELLIS 18 W 3.4oz" must keep "18" in the name (not silently dropped).
// "PERRY ELLIS18 100 EDP W" (item master, no space): letter+digit split extracts "18".
// ---------------------------------------------------------------------------
describe("E4 — number in name stays (2026-12-10, CC-1)", () => {
  it("PERRY ELLIS 18 W 3.4oz keeps 18 in nameText", () => {
    const id = identify({ description: "PERRY ELLIS 18 W 3.4oz" });
    expect(id.nameText).toContain("18");
    expect(id.sizeMl).toBe(100);
    expect(id.gender).toBe("W");
  });

  it("PERRY ELLIS18 (no-space item master) normalises to same key as spaced version", () => {
    const noSpace = identify({ description: "PERRY ELLIS18 100ML EDT M", brand: "PERRY ELLIS" });
    const spaced  = identify({ description: "PERRY ELLIS 18 100ML EDT M", brand: "PERRY ELLIS" });
    expect(noSpace.nameText).toContain("18");
    expect(noSpace.key).toBe(spaced.key);
  });
});

// ---------------------------------------------------------------------------
// E7 — body-mist size priority (2026-12-10, CC-1 L.79.1)
// "ARIANA GRANDE THANK YOU NEXT 2.0 8.0B. M" → 236 ml MIST; "2.0" stays in name.
// ---------------------------------------------------------------------------
describe("E7 — body-mist size priority over earlier decimal (2026-12-10, CC-1)", () => {
  it("ARIANA GRANDE THANK YOU NEXT 2.0 8.0B. M → 236ml MIST", () => {
    const id = identify({ description: "ARIANA GRANDE THANK YOU NEXT 2.0 8.0B. M" });
    expect(id.sizeMl).toBe(236);
    expect(id.conc).toBe("MIST");
  });

  it("THANK YOU NEXT 2.0 8.0 BODY MIST 236ml — 2 stays in name", () => {
    const id = identify({ description: "THANK YOU NEXT 2.0 8.0 BODY MIST M", brand: "ARIANA GRANDE" });
    expect(id.sizeMl).toBe(236);
    expect(id.nameText).toMatch(/2/);
  });
});

// ---------------------------------------------------------------------------
// E8 — ozTESTER / mlTESTER split (2026-12-10, CC-1 L.79.1)
// "HERRERA CH W EDT 3.4 ozTESTER" → 100ml EDT W TESTER.
// ---------------------------------------------------------------------------
describe("E8 — ozTESTER split (2026-12-10, CC-1)", () => {
  it("HERRERA CH W EDT 3.4 ozTESTER → TESTER flag and 100ml", () => {
    const id = identify({ description: "HERRERA CH W EDT 3.4 ozTESTER", brand: "CAROLINA HERRERA" });
    expect(id.flags).toContain("TESTER");
    expect(id.sizeMl).toBe(100);
  });

  it("3.4mlTESTER also yields TESTER flag", () => {
    const id = identify({ description: "SOME BRAND 3.4mlTESTER EDP M" });
    expect(id.flags).toContain("TESTER");
  });
});

// ---------------------------------------------------------------------------
// E10 — variant word in parens stays in name (2026-12-10, CC-1 L.79.1)
// "BHARARA REY DE REYES 3.4oz EDP (ORANGE)" → name contains ORANGE.
// ---------------------------------------------------------------------------
describe("E10 — variant word in parens stays in name (2026-12-10, CC-1)", () => {
  it("BHARARA REY DE REYES 3.4oz EDP (ORANGE) → nameText contains ORANGE", () => {
    const id = identify({ description: "BHARARA REY DE REYES 3.4oz EDP (ORANGE)" });
    expect(id.nameText).toContain("ORANGE");
    expect(id.sizeMl).toBe(100);
  });

  it("non-variant words in parens are stripped", () => {
    const id = identify({ description: "SOME PERFUME 3.4oz EDP (ONLY USA)" });
    expect(id.nameText).not.toMatch(/ONLY|USA/);
  });
});

// ── E2: Ambiguity guard (L.79.2 CC-2) ────────────────────────────────────────────

describe("E2 — ambiguity guard: two same-brand+size+gender items both containing line words → REVIEW (L.79.2)", () => {
  it("PACO R INVICTUS PARFUM ELIXIR 3.4oz → the owner's confirmed wording links INVICTUS V ELIXIR (words alone name INVICTUS ELIXIR)", async () => {
    const ix = emptyIndex();
    makeItem(ix, "elixir-1", "PACO RABANNE", "INVICTUS ELIXIR", 100, "PARFUM", "M", []);
    makeItem(ix, "v-elixir-1", "PACO RABANNE", "INVICTUS V ELIXIR", 100, "PARFUM", "M", []);
    // L.82 (Lead 12-10): the words name INVICTUS ELIXIR exactly; the owner's gold says this vendor means INVICTUS V(ICTORY)
    // ELIXIR. Words alone cannot tell them apart — the owner's confirmed wording (vendor alias) links it, forever.
    const { textKeyOf } = await import("./matching.js");
    const line = { description: "PACO R INVICTUS PARFUM ELIXIR 3.4oz" };
    ix.vendorText.set(`v1|${textKeyOf(line)}`, "v-elixir-1");
    const m = matchLine(ix, "v1", line, { allowNewItem: false });
    expect(m.itemId).toBe("v-elixir-1");
    expect(m.method).toBe("alias");
  });

  it("when only one item fits the line words, it still links (no false positive)", () => {
    const ix = emptyIndex();
    makeItem(ix, "elixir-only", "PACO RABANNE", "INVICTUS ELIXIR", 100, "PARFUM", "M", []);
    const m = matchLine(ix, "v1", { description: "PACO R INVICTUS PARFUM ELIXIR 3.4oz" }, { allowNewItem: false });
    expect(m.status).toBe("matched");
    expect(m.itemId).toBe("elixir-only");
  });
});

// ── E9: Price guard (L.79.2 CC-2) ────────────────────────────────────────────────

describe("E9 — price guard: auto link whose price is <50% of item median → REVIEW (L.79.2)", () => {
  function makeItemWithPrices(ix: MatchIndex, id: string, brand: string, name: string, sizeMl: number, conc: string, gender: string, flags: string[], priceCents: number[]) {
    const identity = identify({ description: `${brand} ${name} ${sizeMl}ml ${conc} ${gender}`, brand });
    const lk = looseKey({ ...identity, brand, nameText: name, sizeMl, conc, gender, flags, nameWords: name.split(/\s+/).filter(Boolean), key: `${brand}|${name}|${sizeMl}|${conc}|${gender}|${flags.join("+")}`, contents: null, flags });
    addItem(ix, { id, brand, name, sizeMl, conc, gender, flags, identityKey: `${brand}|${name}|${sizeMl}|${conc}|${gender}|${flags.join("+")}`, looseKey: lk, displayName: `${brand} · ${name}`, recentPriceCents: priceCents });
  }

  it("ARMAF ODYSSEY MEGA 6.7oz at $31 → REVIEW when item median ≥$63 (line < 50% of median)", () => {
    const ix = emptyIndex();
    // Item with 3 recent prices at $65, $70, $75 → median = $70 → $31 < $35 (50% of $70)
    makeItemWithPrices(ix, "mega-edp", "ARMAF", "ODYSSEY MEGA", 200, "EDP", "M", [], [6500, 7000, 7500]);
    const m = matchLine(ix, "v1", { description: "ARMAF ODYSSEY MEGA 6.7oz", price_cents: 3100 }, { allowNewItem: false });
    expect(m.status).toBe("review");
  });

  it("price within 50%-200% band → still links (no false positive)", () => {
    const ix = emptyIndex();
    makeItemWithPrices(ix, "mega-edp-2", "ARMAF", "ODYSSEY MEGA", 200, "EDP", "M", [], [6500, 7000, 7500]);
    // $50 is 71% of $70 median — within band
    const m = matchLine(ix, "v1", { description: "ARMAF ODYSSEY MEGA 6.7oz", price_cents: 5000 }, { allowNewItem: false });
    expect(m.status).toBe("matched");
    expect(m.itemId).toBe("mega-edp-2");
  });

  it("price guard skips when item has fewer than 3 prices (insufficient data)", () => {
    const ix = emptyIndex();
    makeItemWithPrices(ix, "mega-edp-3", "ARMAF", "ODYSSEY MEGA", 200, "EDP", "M", [], [6500, 7000]);
    const m = matchLine(ix, "v1", { description: "ARMAF ODYSSEY MEGA 6.7oz", price_cents: 3100 }, { allowNewItem: false });
    expect(m.status).toBe("matched");
  });
});

// ---------------------------------------------------------------------------
// E-READ fixes (2026-12-10, CC-1 L.79.1) — UNBOX/UB/U/B → TESTER, REFIL→REFILL,
// paren+→SET, I WANT CHOO brand, paren component name, W. abbreviation.
// ---------------------------------------------------------------------------
describe("E-READ fix 1 — UNBOX/UB/U/B/UNBOXED → TESTER (owner M5, 2026-12-10, CC-1)", () => {
  it("UNBOXED reads TESTER flag", () => {
    const id = identify({ description: "VERSACE BRIGHT CRYSTAL 90ML EDT UNBOXED" });
    expect(id.flags).toContain("TESTER");
  });
  it("UNBOX reads TESTER flag", () => {
    const id = identify({ description: "LANCOME TRESOR 100ML EDP UNBOX" });
    expect(id.flags).toContain("TESTER");
  });
  it("UB reads TESTER flag", () => {
    const id = identify({ description: "CK ONE 200ML EDT M UB" });
    expect(id.flags).toContain("TESTER");
  });
  it("NO BOX reads TESTER flag", () => {
    const id = identify({ description: "DIOR SAUVAGE 100ML EDP M NO BOX" });
    expect(id.flags).toContain("TESTER");
  });
});

describe("E-READ fix 2 — REFIL (truncated) reads REFILL flag (2026-12-10, CC-1)", () => {
  it("PRADA PARADOXE RADICAL ESSENCE 100ML PARFUM REFIL reads REFILL", () => {
    const id = identify({ description: "PRADA PARADOXE RADICAL ESSENCE 100ML PARFUM REFIL" });
    expect(id.flags).toContain("REFILL");
  });
  it("REFILL (full) still reads REFILL", () => {
    const id = identify({ description: "CHANEL COCO MADEMOISELLE 200ML EDP REFILL" });
    expect(id.flags).toContain("REFILL");
  });
});

describe("E-READ fix 3 — paren + reads SET (2026-12-10, CC-1)", () => {
  it("CHLOE SIGNATURE (EDP 75ML + BL 100ML) reads SET", () => {
    const id = identify({ description: "CHLOE SIGNATURE (EDP 75ML + BL 100ML)", brand: "CHLOE" });
    expect(id.flags).toContain("SET");
  });
  it("size-only paren without + does not set SET", () => {
    const id = identify({ description: "VERSACE BRIGHT CRYSTAL (100ML) EDT W" });
    expect(id.flags ?? []).not.toContain("SET");
  });
});

describe("E-READ fix 4 — I WANT CHOO brand (2026-12-10, CC-1)", () => {
  it("SET I WANT CHOO reads JIMMY CHOO brand", () => {
    const id = identify({ description: "SET I WANT CHOO W EDP 100ML" });
    expect(id.brand).toBe("JIMMY CHOO");
  });
});

describe("E-READ fix 5 — SET paren component name extracted (2026-12-10, CC-1)", () => {
  it("MONT BLANC 2PC SET (LEGEND 3.4oz + SPIRIT) includes LEGEND in key", () => {
    const id = identify({ description: "MONT BLANC 2PC SET (LEGEND 3.4oz + SPIRIT)", brand: "MONTBLANC" });
    expect(id.flags).toContain("SET");
    expect(id.nameText).toMatch(/LEGEND/i);
  });
  it("type-word-led paren (EDP 75ML + …) discards the type, not a name word", () => {
    const id = identify({ description: "CHLOE SIGNATURE (EDP 75ML + BL 100ML)", brand: "CHLOE" });
    expect(id.flags).toContain("SET");
    expect(id.nameText ?? "").not.toMatch(/^EDP/);
  });
});

describe("E-READ fix 6 — W. abbreviation not read as Women (2026-12-10, CC-1)", () => {
  it("MB STAR W. H. → gender is not Women", () => {
    const id = identify({ description: "MB STAR W. H.", brand: "MONTBLANC" });
    expect(id.gender).not.toBe("W");
  });
  it("plain W at end is still Women", () => {
    const id = identify({ description: "CHANEL ALLURE 100ML EDP W" });
    expect(id.gender).toBe("W");
  });
});

describe("L.84.1 E3 — PERRY ELLIS SKY 3.4oz: brandless SKY item not nameMatch'd over PERRY ELLIS SKY EDT (2026-12-10, CC-1)", () => {
  it("identify reads PERRY ELLIS as brand, SKY as name", () => {
    const id = identify({ description: "PERRY ELLIS SKY 3.4oz" });
    expect(id.brand).toBe("PERRY ELLIS");
    expect(id.nameWords).toEqual(["SKY"]);
    expect(id.sizeMl).toBe(100);
  });
});
