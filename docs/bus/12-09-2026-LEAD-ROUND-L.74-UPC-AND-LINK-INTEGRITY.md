# ROUND L.74 — UPC & LINK INTEGRITY (perfume app) — LEAD 12-09-2026 17:20 CT (23:20 UTC)

Owner 12-09 16:55 CT: "i want 100% confirmation that upcs throughout the app and files are correct, every single item that you linked to vikram from la esperanza, sonia, omni, broadway and all 40 vendors in the app."

## MEASURED (live app, pulled 2026-12-09 22:59 UTC — all 56 current lists, 55,329 vendor lines, 34,056 items)
Evidence workbook (every line, every verdict): `~/Downloads/12-09-2026-UPC-AND-LINK-VERIFICATION-ALL-VENDORS.xlsx`

| Verdict | Lines |
|---|---|
| 1 UPC verified (UPC on item + name/size/type/tester agree) | 42,436 |
| 2 UPC verified, item attribute wrong | 1,013 |
| 3 verified by description / add vendor UPC | 5,517 |
| 3b probable — vendor line too short (Esperanza 1,077 · Sonia 368) | 4,277 |
| 4 WRONG / CHECK | 1,561 |
| 5 linked item not identifiable (twin items, same display name) | 168 |
| 6 not linked | 357 |

Item master: 79 items hold UPCs of DIFFERENT products; 429 items carry a UPC that fails the GS1 check digit; 0 UPCs on two live items.
Omni: vendor exists, 0 price lists — nothing imported.

Proven wrong examples (from the workbook):
- HAZ International: "YSL L'HOMME 6.8OZ" UPC 3365440328761 sits on XERJOFF PURPLE ACCENTO; "LOEWE 001 EDP" 8426017063098 on LIZ CLAIBORNE CURVE; "PARFUMS DE MARLY ATHENAIS" 3700578509543 on PACO RABANNE OLYMPEA FLORA INTENSE; "HUGO BOSS ICED" 3616301623410 on GIVENCHY GENTLEMAN SOCIETY EXTREME.
- M&R: Jo Milano vials, Hamidi Addicted, Delilah Blanc, Last Night in Paris, Perry 18 Fuego — 9 different products all linked to MAISON ALHAMBRA SO CANDID ROUGE 85 ml.
- Esperanza: POLO BLUE 6.7 EDT → POLO RED 200 EDP; HALLOWEEN MY WISH → BOSS MA VIE L'EAU; ARMANI CODE LE PARFUM → ARMANI CODE EDP; CH BAD BOY LE PARFUM → BAD BOY EDT; TOUS MAN EDT → TOUS MAN SKY EDP (28 Esperanza/Sonia lines proven wrong, listed in tab "Esperanza-Sonia-Broadway", column "Owner-level review").
- Sonia: TESTER BRIGHT CRYSTAL / TESTER CLOUD / TESTER ONE MILLION linked to the REGULAR items.

## ROOT CAUSES (to confirm in code before fixing)
R1 matcher accepts a name link when concentration differs (EDT vs EDP vs PARFUM / LE PARFUM / ELIXIR / ABSOLU / INTENSE / PROFUMO), when tester flag differs, and when size differs (80 vs 100, 125 vs 200).
R2 import writes the vendor line's UPC onto the linked item even when the link was by NAME — a wrong name link then poisons the item's UPC list (HAZ, P and C).
R3 no GS1 check-digit validation on item UPCs (11-digit codes missing the leading 0, typos).
R4 list export shows the stored label, not the item id — a line cannot be tied to one item when two items share a label (ANIMALE, JOOP, VALENTINO UOMO, SALVATORE FERRAGAMO).

## BLOCK L.74.1 — CC-3 (UPC lane, extends L.73.3) — DEADLINE 2026-12-10 12:00 UTC, else CC-1
1. R1: matcher — a name link requires equal concentration class, equal tester flag, equal set flag, size within the oz→ml table (±3 ml); otherwise the line goes to Review, never linked. Guard test with the 12 proven-wrong pairs above (each must NOT link).
2. R2: a vendor UPC is written to an item ONLY when (a) the line linked by that UPC, or (b) the item has no UPC and the name link passed R1. Guard test: HAZ "YSL L'HOMME" line must not add 3365440328761 to XERJOFF.
3. Data repair (audited, reversible, no deletes): remove from each item every UPC whose only evidence is a line that fails R1 (tab "Items with mixed products" + verdict "UPC sits on an item with a different name"); relink those lines through the fixed matcher. Log every change in the item merge/edit history.
4. Re-run my measurement after deploy: export all lists → verdict 4 must drop from 1,561 to the lines the owner still has to decide; paste the before/after counts in OUTBOX-CC-3.md.

## BLOCK L.74.2 — CC-2 (after L.73.2) — DEADLINE 2026-12-10 14:00 UTC, else CC-3
1. R4: list export adds columns ITEM ID and ITEM UPCS (live, merge-followed).
2. R3: GS1 check-digit validation on every UPC write (normalize 11-digit → leading 0; reject invalid with a clear message). Repair the 429 items: where tab "Items with invalid UPC" gives a correct UPC (≤2 digits apart, from that item's own vendor lines), replace it; otherwise move the bad code to "unverified code" and leave the UPC empty. Audit every change.
3. Twin items with identical labels (ANIMALE 100 EDT M / 100 EDP W / 200 EDT M, JOOP 125 TESTER, BVLGARI 100 TESTER, HUGO BOSS 75 EDP W, SALVATORE FERRAGAMO 100 EDT M, VALENTINO UOMO 100 EDT M): show them in Review → owner chooses merge or rename; never auto-merge.
4. "UPC integrity" view in the Price desk: per line the verdict classes 1–6 above (same rules as the workbook) so the owner sees it live, exportable.

## LANE / RULES
Perfume app only (scentsx/perfume). No USMCA writes. No deletes — UPC removals are edits with history. Fast-merge law: feature branch → PR → merge on green with live proof. Report in your OUTBOX with the measured numbers.
