/**
 * MY item codes from MY POS (owner 2026-11-28 19:19 CT: "MY COMPANY CODES ARE FOR EXAMPLE 360 RED MEN, WOULD BE H360R, THAT IS
 * WHAT I TYPE IN MY SYSTEM"; 19:48 CT: "it was in the file i already provided you … it was my item file"). Source: the POS
 * sales-detail export (ADETSALE.CSV — Item, Description per sale line). Each code is read through the SAME matcher every list
 * line goes through (matching.ts — identified correctly or not at all; no fuzzy score links by itself):
 *   - one live item fits, nobody else's code is on it, no other code of this file fits it → TIO code (internal_code) + POS code +
 *     ticket description written, one history event per field;
 *   - two codes fit one item, the item already carries another code, or the code is on another item → listed, nothing written;
 *   - Review / no item → listed with the engine's suggestions.
 * The brand prefix the POS prints ("PE-", "CK-") is HIS abbreviation: only the ones whose own lines spell the brand out are read
 * as that brand; any other prefix is left in the words for the matcher to read.
 */
import type pg from "pg";
import { loadIndex } from "./desk.service.js";
import { matchLine } from "./matching.js";

/** POS prefix → brand. Each one is spelled out in the POS's own descriptions (e.g. "PE-PERRY ELLIS NIGHT", "CK-ETERNITY",
 *  "DG-LIGHT BLUE", "GA-AQUA DE GIO … D'ARMANI") or named by the owner ("CART" = Cartier, 11-28 19:19 CT). */
export const POS_PREFIX_BRAND: Record<string, string> = {
  PE: "PERRY ELLIS", CK: "CALVIN KLEIN", CH: "CAROLINA HERRERA", DG: "DOLCE & GABBANA", BS: "BRITNEY SPEARS", HB: "HUGO BOSS",
  PR: "PACO RABANNE", EA: "ELIZABETH ARDEN", VS: "VICTORIA'S SECRET", MB: "MONT BLANC", RL: "RALPH LAUREN", SF: "SALVATORE FERRAGAMO",
  SFW: "SALVATORE FERRAGAMO", PH: "PARIS HILTON", LC: "LIZ CLAIBORNE", ODLR: "OSCAR DE LA RENTA", AH: "AL HARAMAIN", ADP: "ACQUA DI PARMA",
  B9: "BOND NO. 9", BUL: "BULGARI", DAV: "DAVIDOFF", BEN: "BENETTON", TM: "THIERRY MUGLER", L: "LACOSTE", AZ: "AZZARO",
  BR: "BANANA REPUBLIC", VER: "VERSACE", AG: "ARIANA GRANDE", JCH: "JIMMY CHOO", GA: "GIORGIO ARMANI", MJ: "MARC JACOBS",
  ET: "ELIZABETH TAYLOR", JC: "JUICY COUTURE", DK: "DKNY", EL: "ESTEE LAUDER", CD: "CHRISTIAN DIOR", IM: "ISSEY MIYAKE",
  TH: "TOMMY HILFIGER", DIE: "DIESEL", EH: "ED HARDY", CART: "CARTIER", MK: "MICHAEL KORS", EZ: "ERMENEGILDO ZEGNA", FP: "FERRARI",
  VC: "VINCE CAMUTO", AD: "ADIDAS", JV: "JOHN VARVATOS", VAL: "VALENTINO", KP: "KATY PERRY", AF: "ABERCROMBIE & FITCH",
  EU: "EMANUEL UNGARO", SD: "SALVADOR DALI", CR: "CRISTIANO RONALDO", VW: "VERA WANG", LL: "LOLITA LEMPICKA", RI: "RIHANNA",
  GM: "GUESS", TB: "TOMMY BAHAMA", HOLL: "HOLLISTER", NR: "NINA RICCI", SA: "SWISS ARMY", ANI: "ANIMALE", JPG: "JEAN PAUL GAULTIER",
};

export type PosRow = { code: string; description: string };
type Out = { code: string; description: string; item_id?: string; item?: string; why?: string; suggestions?: { item_id: string; display_name: string; score: number }[] };

/** "SM-SET …" = men's set, "SW-SET …" = women's set (the POS's own section words); "PE-…" = brand prefix; else the words as printed. */
export function readPosLine(description: string): { brand: string | null; text: string; section: string | null } {
  // The POS ticket's own shorthand: "SPY" = spray, "MLL" / "Ml" = ml, "SP100" / "4.2-SP" glued to the size.
  const d = description.toUpperCase().replace(/\bSPY\b/g, "SPRAY").replace(/(\d)\s*MLL\b/g, "$1ML").replace(/(\d)(ML)(?=[A-Z])/g, "$1$2 ")
    .replace(/-SPY?\b/g, " SPRAY").replace(/\s+/g, " ").trim();
  const m = d.match(/^([A-Z0-9&.]{1,8})-(.*)$/i);
  if (!m) return { brand: null, text: d, section: null };
  const p = m[1]!.toUpperCase(), rest = m[2]!.trim();
  if (p === "SM") return { brand: null, text: rest, section: "SETS MEN" };
  if (p === "SW") return { brand: null, text: rest, section: "SETS WOMEN" };
  if (POS_PREFIX_BRAND[p]) return { brand: POS_PREFIX_BRAND[p]!, text: rest, section: null };
  return { brand: null, text: `${m[1]} ${rest}`, section: null };
}

export async function posCodesRun(c: pg.PoolClient, uid: string, rows: PosRow[], apply: boolean) {
  const ix = await loadIndex(c);
  const seen = new Map<string, PosRow>();
  for (const r of rows) { const code = r.code.trim().toUpperCase(); if (code && !seen.has(code)) seen.set(code, { code, description: r.description.replace(/\s+/g, " ").trim() }); }
  const fit = new Map<string, string>();          // code → item
  const byItem = new Map<string, string[]>();     // item → codes that fit it
  const review: Out[] = [], none: Out[] = [];
  for (const r of seen.values()) {
    const p = readPosLine(r.description);
    const m = matchLine(ix, "pos-item-file", { description: p.text, brand: p.brand, section: p.section }, { allowNewItem: false });
    if (m.status === "matched" && m.itemId) { fit.set(r.code, m.itemId); byItem.set(m.itemId, [...(byItem.get(m.itemId) ?? []), r.code]); continue; }
    const o: Out = { ...r, suggestions: m.suggestions.slice(0, 3).map((s) => ({ item_id: s.item_id, display_name: s.display_name, score: s.score })) };
    (m.suggestions.length ? review : none).push(o);
  }
  const cur = new Map((await c.query<{ id: string; internal_code: string | null; pos_code: string | null; ticket_description: string | null; display_name: string }>(
    `SELECT id::text, internal_code, pos_code, ticket_description, display_name FROM perfume.items WHERE id = ANY($1::uuid[])`, [[...byItem.keys()]])).rows.map((x) => [x.id, x]));
  const taken = new Map((await c.query<{ code: string; id: string; display_name: string }>(
    `SELECT upper(internal_code) AS code, id::text, display_name FROM perfume.items WHERE merged_into_id IS NULL AND internal_code IS NOT NULL
     UNION SELECT upper(pos_code), id::text, display_name FROM perfume.items WHERE merged_into_id IS NULL AND pos_code IS NOT NULL`)).rows.map((x) => [x.code, x]));
  const write: Out[] = [], held: Out[] = [];
  let already = 0;
  for (const [code, itemId] of fit) {
    const r = seen.get(code)!, it = cur.get(itemId)!;
    const base: Out = { ...r, item_id: itemId, item: it.display_name };
    const twins = byItem.get(itemId)!;
    const on = taken.get(code);
    if (twins.length === 1 && it.internal_code?.toUpperCase() === code && it.pos_code?.toUpperCase() === code) { already++; continue; }
    if (twins.length > 1) held.push({ ...base, why: `codes ${twins.join(", ")} all fit this item` });
    else if (on && on.id !== itemId) held.push({ ...base, why: `${code} is already on "${on.display_name}"` });
    else if ((it.internal_code && it.internal_code.toUpperCase() !== code) || (it.pos_code && it.pos_code.toUpperCase() !== code)) held.push({ ...base, why: `item already carries ${it.internal_code ?? it.pos_code}` });
    else write.push(base);
  }
  let written = 0;
  if (apply) {
    for (const w of write) {
      const it = cur.get(w.item_id!)!;
      await c.query("SAVEPOINT pos_one");
      try {
        await c.query(`UPDATE perfume.items SET internal_code = COALESCE(internal_code, $2), pos_code = COALESCE(pos_code, $2),
                         ticket_description = COALESCE(ticket_description, $3), updated_at = now() WHERE id = $1::uuid`, [w.item_id, w.code, w.description.slice(0, 200)]);
        if (!it.internal_code) await c.query(`INSERT INTO perfume.item_events (item_id, kind, detail, created_by) VALUES ($1::uuid, 'tio_code', $2::jsonb, $3)`,
          [w.item_id, JSON.stringify({ from: null, to: w.code, source: "POS item file (ADETSALE)", ticket: w.description }), uid]);
        if (!it.pos_code) await c.query(`INSERT INTO perfume.item_events (item_id, kind, detail, created_by) VALUES ($1::uuid, 'edited', $2::jsonb, $3)`,
          [w.item_id, JSON.stringify({ field: "pos_code", from: null, to: w.code, source: "POS item file (ADETSALE)" }), uid]);
        await c.query("RELEASE SAVEPOINT pos_one"); written++;
      } catch (e) { await c.query("ROLLBACK TO SAVEPOINT pos_one"); held.push({ ...w, why: (e as Error).message }); }
    }
  }
  return { codes: seen.size, fit: write.length, already, written, held, review, no_item: none, sample: write.slice(0, 50), fits: write };
}
