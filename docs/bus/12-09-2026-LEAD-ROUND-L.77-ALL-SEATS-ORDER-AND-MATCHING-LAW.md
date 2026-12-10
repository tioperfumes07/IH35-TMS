# ROUND L.77 — 12-09-2026 20:15 CT (12-10 02:15 UTC) — LEAD → CC-1 / CC-2 / CC-3 — ORDER OF WORK + MATCHING LAW (perfume)

Owner 12-09 20:02 CT: "instruct cc1, 2 and 3 and keep them working … not pause at all until this is all fully done complete and perfect … standard sizes, testers, upcs, i want no more mistakes … if you are testing locally and they pass, then you must follow fast merge law, the fast 4 minute weekend merge method."

This round does NOT replace L.73 / L.74 / L.75 / L.76. It fixes the ORDER each seat works in and adds the MATCHING LAW every block must enforce with guard fixtures.

## MEASURED (12-10 01:52–02:10 UTC)
- main 7b75e10189. Merged today: L.73.1 only (CC-1 #30417/#30418). NOT on main: L.73.2 (CC-2 branch cc-2/l73-2-tester-engine in flight), L.73.3, L.74.1, L.74.2, L.75.1, L.75.2, L.76 F15–F20.
- Live app: 61 lists; 55,329 vendor lines; verdict 4 (wrong/check) = 1,561; 79 items hold other products' UPCs; 429 items carry a UPC that fails GS1; 558 twin groups / 1,291 items.
- LEAD fixed by hand tonight: Esperanza LISTA N19 2,106/2,106 linked, Sonia 565/565 linked. Every engine flaw seen while doing it is F15–F20 in L.76.
- cc1/cc2/cc3 had LEAD messages typed but unsent since ~18:00 CT (Enter lost). Sent 19:57 CT. CC-1 sat idle 18:24 → 19:57 CT.

## MATCHING LAW (owner rules — every seat's code + a guard fixture for each line)
M1 STANDARD SIZE. A vendor line with no size = the standard large retail bottle of that fragrance (usually 100 ml; else 105 / 90 ml — whichever size that fragrance's regular bottle is on PCA/MTZ/HK). 3.3 oz / 3.4 oz = 100 ml; 3.6 oz = 105 ml; 3.0 oz = 90 ml; 6.7/6.8 oz = 200 ml; 4.2 oz = 125 ml. A set with no size = the set that holds the standard large bottle. The assumption is SHOWN on the line ("size assumed 100 ml — standard"), never silent.
M2 SAME BOTTLE. 100 ≈ 105 ≈ 120 ml (larger ≤ 1.35× smaller) is the same bottle; 100 is NEVER 60, 50, 30 or a mini. A vendor-printed ml beats the oz conversion.
M3 NO INVENTED VARIANT. A word in the item name that is not on the vendor line (18, Glossy, Wave 2, Précieux 1, Intense, Elixir, Le Parfum, Sport, Night, Noir, Red, Black, Blue, Rush, Extreme, a year) makes the link WRONG — unless the line word is only the abbreviation of it (HB = Hugo Boss, PE = Perry Ellis, ARI = Ariana Grande Ari, D&G, CH, CK, JPG, YSL, ADG). If the line does not say 18, it is not Perry Ellis 18.
M4 CONCENTRATION CLASS. EDT, EDP, EDC, PARFUM, LE PARFUM, EXTRAIT, ELIXIR, INTENSE, ABSOLU, PROFUMO, MIST are different items. A line with no type links only when that brand+name+size exists in ONE class; otherwise Review.
M5 TESTERS. TESTER / TST / T (as a word) / UNBOXED / "W/O BOX" = tester. A tester line NEVER links to the regular item and a tester item NEVER takes the regular bottle's UPC. A tester UPC is written only from a vendor TESTER line that prints its own UPC; otherwise the tester item keeps no UPC (owner: "testers, samples and gifts don't carry UPCs"). Testers link to their regular through items.regular_item_id only. Victoria's Secret unboxed stock = tester.
M6 EDITIONS / REFILL / SETS. RE 24 / RE 26 / COLL 26 / LTD ED / year = separate items. REFILL ≠ regular. Seasonal sets of the same name under different UPCs = the same set item.
M7 UPC AUTHORITY. Same UPC + different description = same item (description changed). A UPC on two products → the description most vendors print for that UPC wins. Reliability for disputes: PCA = MTZ (highest) > all others > HAZ (lowest); for ARMAF: Perfumes Plus first. A UPC is LEARNED onto an item only from a `upc` link, an owner-`confirmed` link, or a key-exact link where brand + name + size + class + gender + tester/set/refill are all on the line. Never from HAZ. Never from a name/alias link.
M8 SONIA. Sonia lines (20-char cut, no size) = regular full size (M1); D. = woman, H. = man, PZ/PZA = pieces.
M9 MISSING ITEM. No item has every attribute of the line → CREATE the item (named from the line + M1), never near-link. Brand-only line → that brand's signature item for gender/size/type.
M10 NOTHING DELETED. Repairs are edits with history (item_events); twins merged only by owner click; archive, never delete.

GUARD (one file, CC-2 owns, every seat adds its fixtures): `apps/backend/src/perfume/matching-law.test.ts` — real Postgres, one `it()` per fixture below, run in the local gate. Fixtures (all measured on prod 12-09):
- "PE NEW M 3.3oz EDT" → PERRY ELLIS · MAN · 100 ml · EDT · Men; must NOT link PERRY ELLIS 18 (M3).
- "HB BOSS NEW D." → HUGO BOSS WOMAN 75 ml EDP (UPC 3616306721760) (owner answer).
- "POLO BLUE 6.7oz EDT M" must NOT link POLO RED 200 EDP (M3/M4).
- "ARMANI CODE LE PARFUM" must NOT link ARMANI CODE EDP (M4). "CH BAD BOY LE PARFUM" ≠ BAD BOY EDT.
- "TESTER BRIGHT CRYSTAL" / "TESTER CLOUD" / "TESTER ONE MILLION" must NOT link the regular items (M5) and must NOT add the regular's UPC.
- HAZ "YSL L'HOMME 6.8OZ EDT MEN" UPC 3365440328761 must NOT reach XERJOFF PURPLE ACCENTO (M7).
- "THE ONLY ONE 100 EDP" ≠ THE ONE (F19). "COACH FOR MEN 3PC SET" → name keeps COACH, no "SET SET" (F20).
- "AZZARO WANTED 3.4 EDT" (no REFILL) ≠ AZZARO WANTED REFILL (M6).
- Sonia "D. GOOD GIRL" (no size) → GOOD GIRL 80 ml EDP Women regular, not a mini (M1/M8).
- "ANIMALE 3.4 EDT M" → ANIMALE 100 ml EDT Men, never the 200 ml (M2).

## ORDER PER SEAT (finish each completely; name any paused block by ROUND in your next OUTBOX line)

### CC-1
1. L.73.1 CLOSE — NOW, 03:00 UTC: you posted "Owner action: load the .xlsb". The owner does not run anything. YOU load `~/Downloads/_claude-work/hk/D365 On hand Report (Formulas) 12072026.xlsb` through your own import endpoint with the owner's live session (built-in browser / your debug browser) and paste: 008 items = 1,607, pieces = 210,859, Nov-vs-Dec new 101 / gone 115. Then L.73.1.6 mail auto-import (attachments "D365 On hand Report*.xlsb" from @hkgdutyfree.com).
2. L.75.1 (RC4 + RC5 + RC8, brand table, label builder, attribute repair 1,013 lines) + L.76 F19 + F20 + F17 fixtures (9 twin pairs) — 18:00 UTC 12-10. Add M3 + F19/F20 fixtures to matching-law.test.ts.
Missed → CC-3 takes it.

### CC-2
1. L.73.2 tester engine (branch cc-2/l73-2-tester-engine) — 06:00 UTC. Enforce M5 in it: tester → regular only via regular_item_id; never the regular's UPC.
2. L.74.2 (RC9 export item id + live UPCs, RC10 GS1 on 429 items, RC11 twin review, integrity view) — 14:00 UTC.
3. L.75.2 (RC3 concentration class, RC6 Sonia D./H./PZ, RC7 PDF reader, dictionaries, identity key + resolver, create-missing, review queue) + L.76 F15 (bulk link_item relinks or lists skipped), F16 (create_new named, 400 not 500), F18 (cached index, limit fits 500 lines) — 20:00 UTC. M1, M2, M4, M8, M9 live in this block. OWN matching-law.test.ts.
Missed → CC-3 takes it.

### CC-3
1. L.73.3 UPC engine — 06:00 UTC (if already done, paste the PR + live counts). M5 + M7 in it.
2. L.74.1 (RC1 UPC learning rule M7 + RC2 auto-alias rule + audited repair of the 79 poisoned items, no deletes, item_events per change) — 12:00 UTC. After deploy paste verdict-4 before/after from the LEAD re-measure.
Add M5 + M7 fixtures to matching-law.test.ts.
Missed → CC-1 takes it.

## LAWS (every seat)
- FAST MERGE: targeted tests + the guards you touched pass locally (real Postgres, your own DB) → push → PR → squash-merge in 4 minutes. Never --no-verify. Never weaken a guard.
- Finish your block completely; then the next one in your list without waiting. Check for local work not pushed: complete → push, merge, deploy, paste the SHA.
- Self-service: you have the same repo, files, Neon, app session and keys as the LEAD. Never hand the owner a command or an "owner action". Fix your own blocker.
- Every OUTBOX line opens with a Laredo CT time stamp. Reply in your daily file in 4 lines: DID / PROOF / BLOCKED / NEXT.
- No test / sample / demo rows in production. Perfume app only; trucking frozen.
- DONE = merged PR + deployed SHA + a re-measurable live number (export, API count) pasted.

## Added 12-09-2026 20:45 CT (12-10 02:45 UTC) — F21 → CC-3 inside L.74.1 (deadline 12:00 UTC 12-10)
| # | Flaw (read in code, main ec41472f98) | File / rule | Required value | Guard |
|---|---|---|---|---|
| F21 | `confirmRow` (desk.service.ts ≈L1068–1075) files the line's UPC on the confirmed item with `ON CONFLICT (upc) DO UPDATE SET item_id` — the barcode MOVES. A TESTER / SET / MINI / REFILL line that prints the regular bottle's UPC (237 live lines in class "UPC match but size/tester differ", LEAD re-measure 12-10 02:30 UTC) cannot be relinked to its tester/set item without stealing the regular's barcode — after that every plain line with that UPC links to the tester. | desk.service.ts confirmRow UPC block | Move the barcode only when the line's kind (tester/set/mini/refill) and class equal the kind of the item that holds it now, or no item holds it. Otherwise keep the barcode where it is and link only this row (M5, M7). Return `upc_kept_on: <item>` so the review tool shows it. | `confirm-keeps-regular-upc-on-tester-relink` in matching-law.test.ts: regular item holds UPC X; tester line with UPC X confirmed to tester item → item_upcs X still on regular; the row on tester; a plain line with X still links regular. |
LEAD holds the 237 relinks until F21 is deployed.

## Added 12-09-2026 21:20 CT (12-10 03:20 UTC) — F22 → CC-1 inside L.75.1 (deadline 18:00 UTC 12-10)
| # | Flaw (measured live 12-10 02:15 UTC, LEAD creates + PATCH read-back) | File / rule | Required value | Guard |
|---|---|---|---|---|
| F22 | The identity/label builder rewrites the owner's typed name on `POST item-file` AND on `PATCH item-file/:id` (PATCH answers `{ok:true}` but the stored name is rebuilt): "GENERIC CAP GWP" → "GENERIC GWP" (CAP dropped, item 98b44c3a); "ONE SHOCK FOR HER 2PC" → "ONE SHOCK HER 2PC SET" (FOR dropped, SET added, item 43ed0dd3); "GENERIC GOLD MAKEUP POUCH GWP" gets flags BODY+VARIOUS (item 0a538909, 60c8509d); "SOLARE" → "SOLARE MINI"; "POLO BIG PONY 4 2PC SET BACKPACK" → "... BACKPACK SET"; "HALLOWEEN MAN BACKPACK GWP" → "HALLOWEEN BACKPACK GWP". | normalize.ts identify / displayNameOf; items.service.ts createItem + updateItemFile | A name typed by the owner (POST or PATCH) is stored as typed (trimmed, upper-cased); kind words (SET, MINI, TESTER) live in flags only and are never appended to the name; CAP / FOR / MAN / WOMAN inside a name stay; MAKEUP / POUCH / BAG never set BODY. PATCH that changes nothing must say so, never `{ok:true}` silently. | `item-name-stored-as-typed`: the 6 names above round-trip POST → GET and PATCH → GET unchanged. |
