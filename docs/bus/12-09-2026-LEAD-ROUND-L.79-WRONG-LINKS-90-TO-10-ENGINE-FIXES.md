# ROUND L.79 — Gold replay: wrong links 90 → 10. The last 10 are engine reading errors — fixtures below.
Lead · 12-09-2026 21:40 CT (12-10 03:40 UTC). Measured with tools/perfume-audit/replay/gold-replay.ts on a read-only prod dump taken after every change.

## What changed in data (Lead, app API, nothing deleted)
- 74 + 9 = 83 twin items merged with POST /perfume/stock-linkage/link (history kept, merged_into_id set). Each pair checked by hand: brand | name | size | conc | gender | flags, UPCs and the vendor lines on each side. Survivor = the item with the real UPC and the most vendor lines (MTZ/PCA UPC authority).
- UPC-conflict pairs merged only after the line proof: Ange ou Demon (3274872396197 on 8 vendors incl. MTZ = same product as 3274870373268, MOD only); Perry Ellis Reserve W (844061018242 PCA/United, 844061000650 Classic/M&R/Elegance — same description); Perry Ellis 18 W (844061006705 seen on B&S only, 0 lines); Frozen Anna (810876036546 B&S only, 0 lines); Game of Spades Win (6970833588614 MTZ only, same description).
- 1 relink: La Esperanza row 1340 "PIERRE CARDIN 6oz BODY SPRAY" ($3.75) → PIERRE CARDIN · BODY · 180 ml · BODY (it sat on PIERRE CARDIN M 6.0oz, $6.75 on the same list — a different product). Gold set corrected for it.
- Not merged on purpose: GUESS MARCIANO W 3PC sets — 085715350640 (PCA, NEW2026) and 085715326331 (Elegance) are different sets.
- Proof: every line of all 55 current lists exported before and after each batch and compared cell by cell — batch 1: 89 lines moved exactly as planned, 55,211 unchanged, 0 other changes; batch 2: 10 moved as planned, 55,290 unchanged, 0 other changes.
- Gold set: 17 expected names repointed to the survivor item + 1 Pierre Cardin correction.

## Gold replay (2,717 owner-approved lines, engine memory of those lines removed)
| run | 1 RIGHT | 2 REVIEW right offered | 3 REVIEW not offered | 4 WRONG LINK |
|---|---|---|---|---|
| r1 12-09 20:30 CT | 1,529 | 755 | 343 | 90 |
| r3 12-09 21:35 CT | 1,547 | 798 | 362 | **10** |

## The 10 wrong links left — each one is the engine misreading a line (fixtures = exact vendor text)
| # | line (vendor) | engine linked | correct item | cause | seat |
|---|---|---|---|---|---|
| E1 | BURBERRY W 3.4oz EDP (Esperanza) | BURBERRY · HER | BURBERRY · BURBERRYS 100 EDP W | M9 brand-only line → signature item | CC-2 (L.75.2) |
| E2 | PACO R INVICTUS PARFUM ELIXIR 3.4oz (Esperanza $102.50) | INVICTUS ELIXIR | INVICTUS V ELIXIR (owner) | two candidates fit the words; engine must send to REVIEW, not link | CC-2 L.79.2 |
| E3 | PERRY ELLIS SKY 3.4oz | brandless SKY 100 EDP W | PERRY ELLIS SKY 100 EDT M | brand lost (RC8) | CC-1 (L.75.1) |
| E4 | PERRY ELLIS 18 W 3.4oz | PERRY ELLIS · WOMAN | PERRY ELLIS18 100 EDP W | the name "18" is dropped | CC-1 L.79.1 |
| E5 | GUESS MARCIANO W 3PCS ET (3.4oz EDP+B/LOTION… | MARCIANO 3PC BODY SET (PCA NEW2026) | MARCIANO 3PC SET EDP W (Elegance) | set contents not compared | CC-2 (L.75.2) |
| E6 | GUESS MARCIANO ( M ) 3PC SET (3.4oz/SHOWER GE… | women's set | MARCIANO 3PC SET EDT Men | set gender ignored | CC-2 (L.75.2) |
| E7 | ARIANA GRANDE THANK YOU NEXT 2.0 8.0B. M | "THANK YOU NEXT 8 0B.M · 60 ml" | THANK YOU NEXT 2 0 MIST 236 ml | "2.0" read as size, "8.0B. M" (8 oz body mist) not read | CC-1 L.79.1 |
| E8 | HERRERA CH W EDT 3.4 ozTESTER | "CH OZTESTER" (no TESTER flag) | CH 100 EDT W TESTER | TESTER glued to "oz" not read | CC-1 L.79.1 |
| E9 | ARMAF ODYSSEY MEGA 6.7oz ($31) | ODYSSEY MEGA 200 EDP | ODYSSEY MEGA BODY 200 MIST | line has no type; price says mist | CC-2 L.79.2 |
| E10 | BHARARA REY DE REYES 3.4oz EDP (ORANGE) | REY REYES | REY REYES ORANGE | variant word inside parentheses dropped | CC-1 L.79.1 |

## Orders
- **L.79.1 CC-1** (normalize.ts reading; after L.75.1, same PR allowed): E4, E7, E8, E10 + each as a fixture in matching-law.test.ts with the exact text above. Rule: a number that is part of the name (18, 212, 360, 1 MILLION) stays in the name; "N.N B. M"/"BODY MIST" reads the body-mist size; "OZTESTER"/"MLTESTER" = TESTER; a colour/variant word in parentheses (ORANGE, BLACK, RED, BLUE, GOLD, INTENSE, ELIXIR) stays in the name. Deadline **12-10 22:00 UTC**; missed → CC-2 takes normalize reading.
- **L.79.2 CC-2** (matching.ts; after L.74.2): (a) AMBIGUITY GUARD — the name/key/loose_key tiers link only when ONE candidate fits; if a second candidate of the same brand+size+gender fits the line words (E2), the line goes to REVIEW with both offered. (b) PRICE GUARD — an auto link (any tier except upc/confirmed) whose price is below 50 % or above 200 % of the item's median price on current lists (≥3 prices) goes to REVIEW (E9). Fixtures E2, E9 in matching-law.test.ts. Deadline **12-11 02:00 UTC**; missed → CC-3.
- **Gate:** Lead re-dumps and runs gold-replay after every perfume matcher PR and posts the table here. The engine is trusted when WRONG LINK = 0 and stays 0.
