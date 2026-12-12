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
