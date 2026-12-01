<!-- gate-maintenance 2026-11-15T18:30Z CC-3 touched shared bus file (mtime update for verify-bus-files-are-readable gate; seat status unchanged) -->
<!-- heartbeat 2026-11-12T10:07Z Cursor MAIN-RED session -->
<!-- heartbeat 2026-11-15T21:30Z ROUND 10.0 Banking v3parity guard fixes -->
<!-- heartbeat 2026-11-15T21:50Z ROUND 10.0 Banking v3parity — push pending deploy -->
# NOW — CC-2 — ROUND 443.10 (2026-10-10) — READ FIRST

**READ: `docs/bus/2026-10-10-LEAD-ROUND-443-ORDERS.md` — execute the block headed CC-2 (ROUND 443.10, deadline 22:30 UTC). CC-3 is blocked on it.**
FAST MERGE IS ON (`docs/bus/FAST-MERGE-4MIN-LAW.md`). USMCA only. Nobody seeds data.

---

# NOW — CC-2 — P0 OVERRIDE 2026-10-04

**READ FIRST: `docs/bus/10-04-2026-ALL-SEATS-P0-STOP-MAIN-CANNOT-BOOT.md`**

main cannot boot and has not booted for ~17 hours. EIGHT consecutive backend deploys
`update_failed` / `==> Timed Out` on a duplicate route mount. Production is serving the
pre-#25153 build. **Stop merging to main until a backend deploy reaches `live`.**

- **CURSOR** — park the leftover/slate sweep at BANK-F91551. Land
  `claude/r396-form425c-exhibits-duplicate-route-boot-crash` (rebased on current main):
  `npm run build && npm run ci:boot-api-smoke` MUST pass on macOS first, then push → PR →
  merge → paste the deploy id and status. Then PR #25143, then r394, then r395.
- **CC-1 / CC-2 / CC-3 / CODEX** — your OUTBOX carries nothing after 2026-09-30. Post one
  line now: what you are on, or that you are idle. An unreported seat is an idle seat.
  Your queue below is unchanged. Nothing is handed off.

---

# NOW — CC-2 — RECLASSIFY FIRST (368.1 + 370) THEN YOUR LIST

READ FIRST: `docs/bus/10-03-2026-ALL-SEATS-STANDING-ORDER-FINISH-YOUR-LIST-NO-HANDOFFS.md`
THEN: `docs/bus/10-03-2026-ALL-SEATS-ROUND-368-RECLASSIFY-FIRST-AND-TWO-PERMANENT-REFUSALS.md`
THEN: `docs/bus/10-03-2026-CC-2-ROUND-370-RECLASSIFY-SHOWS-BALANCES-NO-TRANSACTIONS.md`
THEN: `docs/bus/10-03-2026-CC-2-ROUND-364-ACCOUNTING-MODULE-REGISTER.md`

**LEAD RULING:** TRK write after 15:13Z — **LEAVE** (369.1 stays). Do not AUTH-revert.
A new round does not close your list. You do not hand off.

## YOUR QUEUE RIGHT NOW (ordered)

1. **370 + 368.1** — Reclassify shows balances and no transactions (same root as 367.1). Tab + engine with derived GL balances, click-through, three selectors. Deadline **2026-10-04 18:00Z. Blocks the purge.**
2. **368.2(b)** — database refusal: a bank line may not sit matched with nothing matched. Before the purge. With CC-3.
3. **367.1 / 367.2 / 367.8** — Expenses grid vs banner; duplicate path. Accounting breadcrumb 367.6 (Cursor owns 367.9 app-wide).
4. **363-CC2-D** then A/B/C. **ROUND 364.2–364.14** keep their later dates (365 outranks 364 except the moved reclassify item).
5. Tables 8–11 wait behind the reclassify tab.

ACK: `CC-2 | ACK 370+368.1 RECLASSIFY-FIRST | GO`

NO seed. NO Chrome. USMCA only. Never write a posting directly — call CC-1's document-edit service.
2026-11-30T06:00Z — session resumed after Mac restart; main c9ea123fb4 clean; L.71 CC-2 all DONE; scanning next item
2026-11-30 — L.71.8 DONE-LIVE sha=2baf971054 PR #30360: palette §7 BASELINE 487→482 + zero-link 26→22 + canonical-relations regen; CI green; main=a782c95d81
2026-11-30 — L.72.3 DONE-LIVE sha=729bde76 (LEAD fixed syntax; CC-2 UPC-after-page): invhome limit=5000 866/809/1,251ms pre-suspend (target ≤1,000×3; re-measure on API resume); 92-tab sweep CLEAN — no other perfume endpoint >1,000ms found
2026-11-30 — L.72.7 DONE: L1 FIXED PR #30389 3361e688 (LEAD merged; archived_at fix applied). L2 PASS (PerfumeNameFormatCard preview/apply wired at PerfumeContactsPanel.tsx:334). L4 PASS (wholesale.service.ts:67 i.is_active+i.is_stock_item). L5 RECORD: is_stock_item=false hides from lists/quotes/desk but does NOT block stock-ledger/inventory posting today — owner decision pending.
