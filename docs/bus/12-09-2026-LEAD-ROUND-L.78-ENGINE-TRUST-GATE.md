# ROUND L.78 — ENGINE TRUST GATE (perfume matcher) — LEAD 12-09-2026 20:40 CT (12-10 02:40 UTC)

Owner 20:28 CT: "So what is the permanent solution? I need to trust the engines."

The engine is trusted only when it is MEASURED against lines a person proved by hand. Until this gate passes, no seat may call L.74 / L.75 / L.76 / L.77 done.

## GOLD SET (on main)
`docs/perfume/data/2026-12-10-gold-set-line-to-item.csv` — 2,717 vendor lines, each with the item it MUST link to:
- 2,106 Esperanza LISTA N19 lines (owner-approved line review 12-09, export 19:45 CT)
- 565 Sonia lines (owner-approved line review 12-09, export 19:45 CT)
- 46 other-vendor lines (LEAD review 12-09, verified by re-export)
Every new owner/LEAD hand decision is APPENDED to this file (never edited). It only grows.

## GATE 1 — REPLAY (CC-2 builds, every seat runs before every perfume-matcher merge)
`apps/backend/src/perfume/gold-replay.test.ts` (real Postgres, prod-shaped item file):
1. Load the item master; REMOVE every `confirmed` alias / SKU alias / learned UPC that came from the gold lines themselves (otherwise the engine passes by memory, not by reading).
2. Run `matchLine` on each gold line exactly as an import would.
3. Each line must end as: linked to the expected item, OR sent to Review WITH the expected item among its candidates. A link to ANY other item = FAIL.
4. Required: 0 wrong links. Auto-link rate printed (target ≥ 90 %; below that the review queue grows — measured, not hidden).
5. Output a table per vendor: linked right / review with right candidate / review without it / wrong link. Paste it in the PR body and OUTBOX.
Deadline: 2026-12-10 20:00 UTC with L.75.2. Missed → CC-3.

## GATE 2 — MATCHING LAW fixtures (L.77, `matching-law.test.ts`) — every fixture green.

## GATE 3 — NIGHTLY INTEGRITY (CC-3 builds after L.74.1)
A scheduled job re-runs the integrity classes (UPC verified / attribute wrong / wrong-check / twin / not linked) over every current list and every new import, stores the counts per day, and raises a bell alert when a line that was verified becomes wrong-check, or when an item ends up holding UPCs of different products. Price desk › UPC integrity shows the trend. Deadline 2026-12-11 06:00 UTC.

## GATE 4 — NEW-LIST CHECK (owner-facing, CC-2 with L.75.2 review queue)
Every new import shows, before it is saved as current: lines linked by UPC, by exact key, with an assumption (size assumed, type assumed), and to Review. Nothing linked by a near-name. The owner's one click on a Review line is stored and is added to the gold set.

## DONE = LEAD re-runs Gate 1 on prod data after deploy and posts the per-vendor table; 0 wrong links.

## FIRST MEASUREMENT — 12-09-2026 21:05 CT (12-10 03:05 UTC), LEAD, real engine code (main e17a6ea297) on a read-only prod dump
Tool: `tools/perfume-audit/replay/gold-replay.ts` (memory of the gold lines removed: 1,236 UPCs first seen on those lists, 2,746 aliases).
| | Right | Review, right offered | Review, right NOT offered | WRONG LINK |
|---|---|---|---|---|
| TOTAL 2,717 | 1,529 | 755 | 343 | **90** |
| Esperanza N19 | 1,492 | 367 | 160 | 87 |
| Sonia | 24 | 363 | 175 | 3 |
WRONG LINK by tier: key 63 · name 24 · loose_key 3. Root causes:
- R-A ORPHAN TWINS (≈60): an import created an item from a typo line (GAME OF SPADE, ONE MILLIOM, VITUAL FLOWER, INTESEM, LIMINOUS, RAMZ GOLD Z, HAWAS BLACK Z, CH OZTESTER, LE INTENSE …); the line was later hand-linked to the right item; the orphan stayed and its key equals the line's key → next import links the orphan. FIX: (1) LEAD merges every orphan into the item its line was hand-linked to (merge with history, nothing deleted); (2) RC11 in CC-2 L.74.2: create_new / new_item refuses when compact key, typo distance ≤ 2 or brand table says a same-bottle item exists → Review.
- R-B READING ERRORS (≈30): 3.6 oz → 110 (RC5, CC-1); LE PARFUM → "LE" (RC3/RC4); brand lost / wrong (PERRY ELLIS SKY → "SKY", POLO SPORT FRESH → brand FRESH, TOY STORY → Moschino) (RC8, CC-1); set gender ignored (GUESS MARCIANO M set → Women set) (CC-2 L.75.2); brand-only line not to signature item (BURBERRY W EDP) (M9, CC-2).
Gate passes at 0 WRONG LINK. Re-run after every merge that touches matching.ts / normalize.ts / desk.service.ts.
